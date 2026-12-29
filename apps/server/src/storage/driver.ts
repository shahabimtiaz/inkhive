import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import { unavailable } from '../errors.ts'

export type Param = string | number | null | Uint8Array
export type Row = Record<string, unknown>
export type Query = <T = Row>(sql: string, params?: Param[]) => Promise<T[]>

/** The little that differs between databases. Queries use `$1` placeholders. */
export interface Driver {
  readonly types: { blob: string; bigint: string; sequence: string }
  query: Query
  /** Runs `work` in one transaction, rolled back when it throws. */
  transaction<T>(work: (query: Query) => Promise<T>): Promise<T>
  /** Runs several reads against one consistent view of the data. */
  snapshot<T>(work: (query: Query) => Promise<T>): Promise<T>
  close(): Promise<void>
}

const SQLITE_BUSY = 5
const LOCK_TIMEOUT_MS = 10_000

const isBusy = (error: unknown) => ((error as { errcode?: number } | null)?.errcode ?? 0) % 256 === SQLITE_BUSY

export function sqliteDriver(file: string): Driver {
  mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  // Every shard has its own connection: WAL lets them read while another one writes.
  db.exec(`PRAGMA busy_timeout = ${LOCK_TIMEOUT_MS}`)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = FULL')
  db.exec('PRAGMA foreign_keys = ON')
  // SQLite would wait for other writers by blocking the whole thread, so `patiently` does the waiting.
  db.exec('PRAGMA busy_timeout = 0')

  const statements = new Map<string, StatementSync>()
  const run: Query = async <T>(sql: string, params: Param[] = []) => {
    let statement = statements.get(sql)
    if (!statement) {
      statement = db.prepare(sql.replace(/\$(\d+)/g, '?$1'))
      statements.set(sql, statement)
    }
    return statement.all(...params) as T[]
  }

  // One connection means one transaction at a time, so everything waits its turn.
  let tail: Promise<unknown> = Promise.resolve()
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const result = tail.then(task)
    tail = result.catch(() => {})
    return result
  }
  /** Tries again while another connection is writing. Other tasks, such as reads, go first in the meantime. */
  const patiently = async <T>(task: () => Promise<T>): Promise<T> => {
    const deadline = Date.now() + LOCK_TIMEOUT_MS
    for (;;) {
      try {
        return await enqueue(task)
      } catch (error) {
        if (!isBusy(error)) throw error
        if (Date.now() > deadline) throw unavailable('The database is locked by another program, try again in a moment')
      }
      await sleep(2 + Math.random() * 20)
    }
  }
  const transact = <T>(begin: string, work: (query: Query) => Promise<T>) =>
    patiently(async () => {
      db.exec(begin)
      try {
        const result = await work(run)
        db.exec('COMMIT')
        return result
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    })

  return {
    types: { blob: 'BLOB', bigint: 'INTEGER', sequence: 'INTEGER PRIMARY KEY AUTOINCREMENT' },
    query: (sql, params) => patiently(() => run(sql, params)),
    transaction: (work) => transact('BEGIN IMMEDIATE', work),
    snapshot: (work) => transact('BEGIN', work),
    close: () => enqueue(async () => db.close()),
  }
}

export function postgresDriver(connectionString: string, poolSize: number): Driver {
  const pool = new pg.Pool({
    connectionString,
    max: poolSize,
    connectionTimeoutMillis: 10_000,
    types: {
      // BIGINT columns only hold timestamps, sizes and sequence numbers, all below 2^53.
      getTypeParser: ((oid: number, format?: 'text') =>
        oid === pg.types.builtins.INT8 ? Number : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser,
    },
  })
  // A connection that drops must not crash the process. The query using it fails and the pool replaces it.
  pool.on('error', () => {})
  pool.on('connect', (client) => client.on('error', () => {}))

  const queryWith =
    (client: pg.Pool | pg.PoolClient): Query =>
    async <T>(sql: string, params: Param[] = []) => {
      const values = params.map((value) =>
        value instanceof Uint8Array ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : value,
      )
      return (await client.query(sql, values)).rows as T[]
    }

  const transact = async <T>(begin: string, work: (query: Query) => Promise<T>) => {
    const client = await pool.connect()
    let broken: Error | undefined
    try {
      await client.query(begin)
      const result = await work(queryWith(client))
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: Error) => {
        broken = rollbackError
      })
      throw error
    } finally {
      client.release(broken)
    }
  }

  return {
    types: { blob: 'BYTEA', bigint: 'BIGINT', sequence: 'BIGSERIAL PRIMARY KEY' },
    query: queryWith(pool),
    transaction: (work) => transact('BEGIN', work),
    snapshot: (work) => transact('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', work),
    close: () => pool.end(),
  }
}
