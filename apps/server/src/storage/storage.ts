import { randomUUID } from 'node:crypto'
import type { Config } from '../config.ts'
import { type Driver, type Param, postgresDriver, sqliteDriver } from './driver.ts'

export interface DocumentRecord {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  sizeBytes: number
  status: 'ok' | 'quarantined'
  crashCount: number
}

export interface VersionRecord {
  id: string
  documentId: string
  label: string | null
  author: string | null
  createdAt: number
  pinned: boolean
  sizeBytes: number
}

export interface FileRecord {
  id: string
  name: string
  type: string
  size: number
}

/** Everything needed to rebuild a document, and to replace it safely after compaction. */
export interface StoredState {
  updates: Uint8Array[]
  /** Highest log entry included in `updates`. */
  lastSeq: number
  /** Changes with every compaction. */
  revision: number
  createdAt: number
  crashCount: number
}

export interface ListOptions {
  query?: string
  limit: number
  cursor?: { updatedAt: number; id: string }
  /** Limits the result to these ids or `prefix*` patterns. Undefined means no limit. */
  patterns?: string[]
}

export interface AppendResult {
  pendingUpdates: number
  pendingBytes: number
  sizeBytes: number
}

export interface NewPassage {
  /** Of everything below. */
  hash: string
  /** The words of all of it, ready for searching. */
  words: string
  title: string
  section: string
  text: string
}

export interface ScannedPassage {
  id: number
  documentId: string
  words: string
  vector: Uint8Array | null
}

export interface PassageRecord {
  id: number
  documentId: string
  title: string
  section: string
  text: string
}

const MAX_SEARCH_TEXT = 200_000
const STEP_SIZE = 200

function* steps<T>(items: T[]): Generator<T[]> {
  for (let start = 0; start < items.length; start += STEP_SIZE) yield items.slice(start, start + STEP_SIZE)
}

const DOCUMENT_COLUMNS = `id, title, created_at AS "createdAt", updated_at AS "updatedAt",
  size_bytes AS "sizeBytes", status, crash_count AS "crashCount"`
const VERSION_COLUMNS = `id, document_id AS "documentId", label, author, created_at AS "createdAt",
  pinned, size_bytes AS "sizeBytes"`

type VersionRow = Omit<VersionRecord, 'pinned'> & { pinned: number }
const toVersion = (row: VersionRow): VersionRecord => ({ ...row, pinned: row.pinned === 1 })

/** Nested in halves, because SQLite limits how deep a chain of ORs may get. */
function anyOf(conditions: string[]): string {
  if (conditions.length === 1) return conditions[0]!
  const middle = conditions.length >> 1
  return `(${anyOf(conditions.slice(0, middle))} OR ${anyOf(conditions.slice(middle))})`
}

/** Matches ids the same way as `accessTo`. Not with LIKE, which ignores upper and lower case in SQLite. */
function idCondition(column: string, patterns: string[], bind: (value: Param) => string): string {
  return anyOf(
    patterns.map((pattern) => {
      if (!pattern.endsWith('*')) return `${column} = ${bind(pattern)}`
      const prefix = pattern.slice(0, -1)
      return `substr(${column}, 1, ${[...prefix].length}) = ${bind(prefix)}`
    }),
  )
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&')

/**
 * A document is one compacted snapshot plus a log of the updates made since. Saving only ever
 * appends to the log, so no save can replace existing content, and its cost depends on the size
 * of the change instead of the size of the document.
 */
export class Storage {
  readonly #driver: Driver

  constructor(driver: Driver) {
    this.#driver = driver
  }

  async migrate(): Promise<void> {
    const { blob, bigint, sequence } = this.#driver.types
    const statements = [
      `CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        body_text TEXT NOT NULL DEFAULT '',
        created_at ${bigint} NOT NULL,
        updated_at ${bigint} NOT NULL,
        size_bytes ${bigint} NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'ok',
        crash_count INTEGER NOT NULL DEFAULT 0
      )`,
      'CREATE INDEX IF NOT EXISTS documents_recent ON documents (updated_at DESC, id DESC)',
      `CREATE TABLE IF NOT EXISTS snapshots (
        document_id TEXT PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        data ${blob} NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS updates (
        seq ${sequence},
        document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
        size_bytes INTEGER NOT NULL,
        data ${blob} NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS updates_by_document ON updates (document_id, seq)',
      `CREATE TABLE IF NOT EXISTS versions (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
        label TEXT,
        author TEXT,
        created_at ${bigint} NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        size_bytes ${bigint} NOT NULL,
        data ${blob} NOT NULL
      )`,
      'CREATE INDEX IF NOT EXISTS versions_by_document ON versions (document_id, created_at DESC)',
      `CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        size ${bigint} NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS document_files (
        document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
        file_id TEXT NOT NULL REFERENCES files (id) ON DELETE CASCADE,
        PRIMARY KEY (document_id, file_id)
      )`,
      'CREATE INDEX IF NOT EXISTS document_files_by_file ON document_files (file_id)',
      `CREATE TABLE IF NOT EXISTS deleted_documents (
        id TEXT PRIMARY KEY,
        deleted_at ${bigint} NOT NULL
      )`,
      // The index for questions. Everything in it can be made again from the documents.
      `CREATE TABLE IF NOT EXISTS indexed_documents (
        document_id TEXT PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
        updated_at ${bigint} NOT NULL,
        indexed_at ${bigint} NOT NULL
      )`,
      // Reading a column means reading those before it, so the one that a search skips comes last.
      `CREATE TABLE IF NOT EXISTS passages (
        id ${sequence},
        document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
        hash TEXT NOT NULL,
        embedded_with TEXT,
        words TEXT NOT NULL,
        vector ${blob},
        title TEXT NOT NULL,
        section TEXT NOT NULL,
        content TEXT NOT NULL,
        UNIQUE (document_id, hash)
      )`,
      'CREATE INDEX IF NOT EXISTS passages_by_embedding ON passages (embedded_with, id)',
    ]
    for (const statement of statements) await this.#driver.query(statement)
  }

  async ping(): Promise<void> {
    await this.#driver.query('SELECT 1')
  }

  close(): Promise<void> {
    return this.#driver.close()
  }

  // Documents

  /**
   * Returns null when the id is taken or belonged to a deleted document. Somebody may still hold an
   * offline copy of that one, which would merge its content into a new document with the same id.
   */
  createDocument(input: { id: string; title: string; state?: Uint8Array; text?: string }): Promise<DocumentRecord | null> {
    const now = Date.now()
    return this.#driver.transaction(async (query) => {
      const rows = await query<DocumentRecord>(
        `INSERT INTO documents (id, title, body_text, created_at, updated_at, size_bytes)
         VALUES ($1, $2, $3, $4, $4, $5) ON CONFLICT (id) DO NOTHING RETURNING ${DOCUMENT_COLUMNS}`,
        [input.id, input.title, (input.text ?? '').slice(0, MAX_SEARCH_TEXT), now, input.state?.byteLength ?? 0],
      )
      const created = rows[0]
      if (!created) return null
      // Checked after the insert, which has waited for a deletion that was still running.
      const used = await query('SELECT id FROM deleted_documents WHERE id = $1', [input.id])
      if (used.length > 0) {
        await query('DELETE FROM documents WHERE id = $1', [input.id])
        return null
      }
      if (input.state) {
        await query('INSERT INTO snapshots (document_id, revision, data) VALUES ($1, 1, $2)', [input.id, input.state])
      }
      return created
    })
  }

  async getDocument(id: string): Promise<DocumentRecord | null> {
    const rows = await this.#driver.query<DocumentRecord>(`SELECT ${DOCUMENT_COLUMNS} FROM documents WHERE id = $1`, [id])
    return rows[0] ?? null
  }

  async listDocuments(options: ListOptions): Promise<DocumentRecord[]> {
    const params: Param[] = []
    const bind = (value: Param) => `$${params.push(value)}`
    const conditions: string[] = []

    if (options.patterns && !options.patterns.includes('*')) {
      if (options.patterns.length === 0) return []
      conditions.push(idCondition('id', options.patterns, bind))
    }
    if (options.query) {
      const term = bind(`%${escapeLike(options.query.toLowerCase())}%`)
      conditions.push(`(LOWER(title) LIKE ${term} ESCAPE '\\' OR LOWER(body_text) LIKE ${term} ESCAPE '\\')`)
    }
    if (options.cursor) {
      const updatedAt = bind(options.cursor.updatedAt)
      conditions.push(`(updated_at < ${updatedAt} OR (updated_at = ${updatedAt} AND id < ${bind(options.cursor.id)}))`)
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
    return this.#driver.query<DocumentRecord>(
      `SELECT ${DOCUMENT_COLUMNS} FROM documents ${where} ORDER BY updated_at DESC, id DESC LIMIT ${bind(options.limit)}`,
      params,
    )
  }

  async renameDocument(id: string, title: string): Promise<DocumentRecord | null> {
    const rows = await this.#driver.query<DocumentRecord>(
      `UPDATE documents SET title = $2, updated_at = $3 WHERE id = $1 RETURNING ${DOCUMENT_COLUMNS}`,
      [id, title, Date.now()],
    )
    return rows[0] ?? null
  }

  /** Returns the ids of files no document uses any more, or null when there was no such document. */
  deleteDocument(id: string): Promise<string[] | null> {
    return this.#driver.transaction(async (query) => {
      const linked = await query<{ id: string }>('SELECT file_id AS id FROM document_files WHERE document_id = $1', [id])
      const deleted = await query('DELETE FROM documents WHERE id = $1 RETURNING id', [id])
      if (deleted.length === 0) return null
      await query('INSERT INTO deleted_documents (id, deleted_at) VALUES ($1, $2)', [id, Date.now()])
      const orphans: string[] = []
      for (const file of linked) {
        const removed = await query(
          `DELETE FROM files WHERE id = $1
           AND NOT EXISTS (SELECT 1 FROM document_files WHERE file_id = $1) RETURNING id`,
          [file.id],
        )
        if (removed.length > 0) orphans.push(file.id)
      }
      return orphans
    })
  }

  // Document state

  /** Returns null when the document does not exist. Any read problem throws: it never looks like an empty document. */
  loadState(id: string): Promise<StoredState | null> {
    // One consistent view: a compaction between the reads would move log entries into the snapshot.
    return this.#driver.snapshot(async (query) => {
      const [document] = await query<{ createdAt: number; crashCount: number }>(
        'SELECT created_at AS "createdAt", crash_count AS "crashCount" FROM documents WHERE id = $1',
        [id],
      )
      if (!document) return null
      const [snapshot] = await query<{ revision: number; data: Uint8Array }>(
        'SELECT revision, data FROM snapshots WHERE document_id = $1',
        [id],
      )
      const log = await query<{ seq: number; data: Uint8Array }>(
        'SELECT seq, data FROM updates WHERE document_id = $1 ORDER BY seq',
        [id],
      )
      return {
        updates: [...(snapshot ? [snapshot.data] : []), ...log.map((entry) => entry.data)],
        lastSeq: log.at(-1)?.seq ?? 0,
        revision: snapshot?.revision ?? 0,
        createdAt: document.createdAt,
        crashCount: document.crashCount,
      }
    })
  }

  /** Returns null when the document was deleted. */
  appendUpdate(id: string, update: Uint8Array): Promise<AppendResult | null> {
    return this.#driver.transaction(async (query) => {
      // Updating the row first makes writers of one document queue up, which keeps `seq` in commit order.
      const rows = await query<{ sizeBytes: number }>(
        `UPDATE documents SET updated_at = $2, size_bytes = size_bytes + $3
         WHERE id = $1 RETURNING size_bytes AS "sizeBytes"`,
        [id, Date.now(), update.byteLength],
      )
      const document = rows[0]
      if (!document) return null
      await query('INSERT INTO updates (document_id, size_bytes, data) VALUES ($1, $2, $3)', [id, update.byteLength, update])
      const [pending] = await query<{ count: number; bytes: number }>(
        `SELECT CAST(COUNT(*) AS INTEGER) AS count, CAST(COALESCE(SUM(size_bytes), 0) AS ${this.#driver.types.bigint}) AS bytes
         FROM updates WHERE document_id = $1`,
        [id],
      )
      return { pendingUpdates: pending?.count ?? 0, pendingBytes: pending?.bytes ?? 0, sizeBytes: document.sizeBytes }
    })
  }

  /**
   * Replaces the snapshot and the log entries it covers with `state`. Returns false without changing
   * anything when another compaction finished since `base` was read, or when it is another document.
   */
  compact(id: string, base: StoredState, state: Uint8Array, text: string): Promise<boolean> {
    return this.#driver.transaction(async (query) => {
      // Locks the row, so that nobody else changes the document until this is done.
      const known = await query('UPDATE documents SET body_text = body_text WHERE id = $1 AND created_at = $2 RETURNING id', [
        id,
        base.createdAt,
      ])
      if (known.length === 0) return false
      const current = await query<{ revision: number }>('SELECT revision FROM snapshots WHERE document_id = $1', [id])
      if ((current[0]?.revision ?? 0) !== base.revision) return false
      await query(
        `INSERT INTO snapshots (document_id, revision, data) VALUES ($1, $2, $3)
         ON CONFLICT (document_id) DO UPDATE SET revision = excluded.revision, data = excluded.data`,
        [id, base.revision + 1, state],
      )
      await query('DELETE FROM updates WHERE document_id = $1 AND seq <= $2', [id, base.lastSeq])
      await query(
        `UPDATE documents SET body_text = $3,
           size_bytes = $2 + (SELECT COALESCE(SUM(size_bytes), 0) FROM updates WHERE document_id = $1)
         WHERE id = $1`,
        [id, state.byteLength, text.slice(0, MAX_SEARCH_TEXT)],
      )
      return true
    })
  }

  // Quarantine

  /** Counts a crash while loading and quarantines the document once it reached `limit`. */
  async recordCrash(id: string, limit: number): Promise<DocumentRecord | null> {
    const rows = await this.#driver.query<DocumentRecord>(
      `UPDATE documents SET crash_count = crash_count + 1,
         status = CASE WHEN crash_count + 1 >= $2 THEN 'quarantined' ELSE status END
       WHERE id = $1 RETURNING ${DOCUMENT_COLUMNS}`,
      [id, limit],
    )
    return rows[0] ?? null
  }

  /** Called after a document was opened successfully. A quarantine stays until somebody lifts it. */
  async resetCrashCount(id: string): Promise<void> {
    await this.#driver.query("UPDATE documents SET crash_count = 0 WHERE id = $1 AND status = 'ok'", [id])
  }

  /** Also lifts a quarantine. */
  clearCrashes(id: string): Promise<DocumentRecord | null> {
    return this.#driver.transaction(async (query) => {
      const rows = await query<DocumentRecord>(
        `UPDATE documents SET crash_count = 0, status = 'ok' WHERE id = $1 RETURNING ${DOCUMENT_COLUMNS}`,
        [id],
      )
      // The index passed it over while it was in quarantine.
      await query('DELETE FROM indexed_documents WHERE document_id = $1', [id])
      return rows[0] ?? null
    })
  }

  // The index for questions

  /** Documents that changed since they were indexed, or never were. Reads only indexes, so it is cheap. */
  staleDocuments(limit: number): Promise<{ id: string; updatedAt: number; indexedAt: number | null }[]> {
    return this.#driver.query(
      `SELECT d.id, d.updated_at AS "updatedAt", i.indexed_at AS "indexedAt"
       FROM documents d LEFT JOIN indexed_documents i ON i.document_id = d.id
       WHERE i.updated_at IS NULL OR i.updated_at <> d.updated_at
       ORDER BY d.updated_at DESC, d.id DESC LIMIT $1`,
      [limit],
    )
  }

  /**
   * Makes `passages` the ones of this document. Those that stay the same are left alone and keep their
   * vectors. Written in small steps, so that people who save in the meantime do not wait.
   */
  async savePassages(document: Pick<DocumentRecord, 'id' | 'updatedAt'>, passages: NewPassage[]): Promise<void> {
    const known = await this.#driver.query<{ id: number; hash: string }>(
      'SELECT id, hash FROM passages WHERE document_id = $1',
      [document.id],
    )
    const knownHashes = new Set(known.map((passage) => passage.hash))
    const wanted = new Map(passages.map((passage) => [passage.hash, passage]))
    const added = [...wanted.values()].filter((passage) => !knownHashes.has(passage.hash))
    const removed = known.filter((passage) => !wanted.has(passage.hash))

    for (const step of steps(added)) {
      await this.#driver.transaction(async (query) => {
        for (const { hash, words, title, section, text } of step) {
          // Selecting the document adds nothing when it was deleted in the meantime.
          await query(
            `INSERT INTO passages (document_id, hash, words, title, section, content)
             SELECT id, $2, $3, $4, $5, $6 FROM documents WHERE id = $1 ON CONFLICT (document_id, hash) DO NOTHING`,
            [document.id, hash, words, title, section, text],
          )
        }
      })
    }
    for (const step of steps(removed)) {
      await this.#driver.query(
        `DELETE FROM passages WHERE id IN (${step.map((_, index) => `$${index + 1}`).join(', ')})`,
        step.map((passage) => passage.id),
      )
    }
    // Last, so that an interrupted run is done again.
    await this.#driver.query(
      `INSERT INTO indexed_documents (document_id, updated_at, indexed_at)
       SELECT id, $2, $3 FROM documents WHERE id = $1
       ON CONFLICT (document_id) DO UPDATE SET updated_at = excluded.updated_at, indexed_at = excluded.indexed_at`,
      [document.id, document.updatedAt, Date.now()],
    )
  }

  /** Vectors of different models cannot be compared, so those of any other model than this one go. */
  async keepVectorsOf(model: string): Promise<void> {
    await this.#driver.query(
      'UPDATE passages SET vector = NULL, embedded_with = NULL WHERE embedded_with < $1 OR embedded_with > $1',
      [model],
    )
  }

  passagesWithoutVector(limit: number): Promise<{ id: number; title: string; section: string; text: string }[]> {
    return this.#driver.query(
      'SELECT id, title, section, content AS text FROM passages WHERE embedded_with IS NULL ORDER BY id LIMIT $1',
      [limit],
    )
  }

  /** Without a vector the passage counts as done, and is only found by its words. */
  async saveVectors(model: string, vectors: { id: number; vector: Uint8Array | null }[]): Promise<void> {
    await this.#driver.transaction(async (query) => {
      for (const { id, vector } of vectors) {
        await query('UPDATE passages SET vector = $2, embedded_with = $3 WHERE id = $1', [id, vector, model])
      }
    })
  }

  /** One step of a walk through all passages of the documents that `patterns` allow. */
  async scanPassages(options: { after: number; limit: number; patterns?: string[]; vectors: boolean }): Promise<ScannedPassage[]> {
    const params: Param[] = [options.after, options.limit]
    const conditions = ['id > $1']
    if (options.patterns && !options.patterns.includes('*')) {
      if (options.patterns.length === 0) return []
      conditions.push(idCondition('document_id', options.patterns, (value) => `$${params.push(value)}`))
    }
    return this.#driver.query<ScannedPassage>(
      `SELECT id, document_id AS "documentId", words, ${options.vectors ? 'vector' : 'NULL AS vector'} FROM passages
       WHERE ${conditions.join(' AND ')} ORDER BY id LIMIT $2`,
      params,
    )
  }

  /** In no particular order, and without those of documents in quarantine. */
  async readPassages(ids: number[]): Promise<PassageRecord[]> {
    if (ids.length === 0) return []
    return this.#driver.query<PassageRecord>(
      `SELECT p.id, p.document_id AS "documentId", d.title, p.section, p.content AS text
       FROM passages p JOIN documents d ON d.id = p.document_id
       WHERE d.status = 'ok' AND p.id IN (${ids.map((_, index) => `$${index + 1}`).join(', ')})`,
      ids,
    )
  }

  // Versions

  async createVersion(input: {
    documentId: string
    label: string | null
    author: string | null
    pinned: boolean
    state: Uint8Array
  }): Promise<VersionRecord> {
    const rows = await this.#driver.query<VersionRow>(
      `INSERT INTO versions (id, document_id, label, author, created_at, pinned, size_bytes, data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${VERSION_COLUMNS}`,
      [
        randomUUID(),
        input.documentId,
        input.label,
        input.author,
        Date.now(),
        input.pinned ? 1 : 0,
        input.state.byteLength,
        input.state,
      ],
    )
    return toVersion(rows[0]!)
  }

  async listVersions(documentId: string): Promise<VersionRecord[]> {
    const rows = await this.#driver.query<VersionRow>(
      `SELECT ${VERSION_COLUMNS} FROM versions WHERE document_id = $1 ORDER BY created_at DESC, id DESC`,
      [documentId],
    )
    return rows.map(toVersion)
  }

  async lastVersionAt(documentId: string): Promise<number | null> {
    const rows = await this.#driver.query<{ at: number | null }>(
      'SELECT MAX(created_at) AS at FROM versions WHERE document_id = $1',
      [documentId],
    )
    return rows[0]?.at ?? null
  }

  async readVersion(documentId: string, id: string): Promise<Uint8Array | null> {
    const rows = await this.#driver.query<{ data: Uint8Array }>(
      'SELECT data FROM versions WHERE document_id = $1 AND id = $2',
      [documentId, id],
    )
    return rows[0]?.data ?? null
  }

  async labelVersion(documentId: string, id: string, label: string): Promise<VersionRecord | null> {
    const rows = await this.#driver.query<VersionRow>(
      `UPDATE versions SET label = $3, pinned = 1 WHERE document_id = $1 AND id = $2 RETURNING ${VERSION_COLUMNS}`,
      [documentId, id, label],
    )
    return rows[0] ? toVersion(rows[0]) : null
  }

  async deleteVersion(documentId: string, id: string): Promise<boolean> {
    const rows = await this.#driver.query('DELETE FROM versions WHERE document_id = $1 AND id = $2 RETURNING id', [
      documentId,
      id,
    ])
    return rows.length > 0
  }

  // Files

  async addFile(documentId: string, file: FileRecord): Promise<void> {
    await this.#driver.transaction(async (query) => {
      await query('INSERT INTO files (id, name, type, size) VALUES ($1, $2, $3, $4)', [file.id, file.name, file.type, file.size])
      await query('INSERT INTO document_files (document_id, file_id) VALUES ($1, $2)', [documentId, file.id])
    })
  }

  async getFile(id: string): Promise<FileRecord | null> {
    const rows = await this.#driver.query<FileRecord>('SELECT id, name, type, size FROM files WHERE id = $1', [id])
    return rows[0] ?? null
  }

  async shareFiles(fromDocumentId: string, toDocumentId: string): Promise<void> {
    await this.#driver.query(
      'INSERT INTO document_files (document_id, file_id) SELECT $2, file_id FROM document_files WHERE document_id = $1',
      [fromDocumentId, toDocumentId],
    )
  }
}

export function openStorage(config: Pick<Config, 'databaseUrl' | 'dataDir'>, poolSize = 5): Storage {
  return new Storage(
    config.databaseUrl ? postgresDriver(config.databaseUrl, poolSize) : sqliteDriver(`${config.dataDir}/inkhive.db`),
  )
}
