import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import pg from 'pg'
import { openStorage, type Storage } from '../src/storage/storage.ts'
import { tempDir, until } from './helpers.ts'

const bytes = (...values: number[]) => new Uint8Array(values)
const databaseUrl = process.env.TEST_DATABASE_URL

const databases: Record<string, (t: TestContext) => Promise<Storage>> = {
  sqlite: async (t) => openStorage({ databaseUrl: null, dataDir: await tempDir(t) }),
  ...(databaseUrl && { postgres: async () => openStorage({ databaseUrl, dataDir: '' }) }),
}

for (const [name, open] of Object.entries(databases)) {
  const storageTest = (title: string, run: (storage: Storage, id: string) => Promise<void>) =>
    test(`${name}: ${title}`, async (t) => {
      const storage = await open(t)
      await storage.migrate()
      await storage.migrate()
      const id = `doc-${randomUUID()}`
      try {
        await run(storage, id)
      } finally {
        await storage.close()
      }
    })
  const plain = (updates: Uint8Array[] | undefined) => updates?.map((update) => [...update])

  storageTest('a missing document is not an empty document', async (storage, id) => {
    assert.equal(await storage.loadState(id), null)
    assert.equal(await storage.appendUpdate(id, bytes(1)), null)
    await storage.createDocument({ id, title: 'T' })
    assert.deepEqual((await storage.loadState(id))?.updates, [])
    assert.equal(await storage.createDocument({ id, title: 'again' }), null)
  })

  storageTest('updates are appended and compacted', async (storage, id) => {
    await storage.createDocument({ id, title: 'T', state: bytes(0) })
    await storage.appendUpdate(id, bytes(1))
    assert.deepEqual(await storage.appendUpdate(id, bytes(2, 2)), { pendingUpdates: 2, pendingBytes: 3, sizeBytes: 4 })
    const base = (await storage.loadState(id))!
    assert.deepEqual(plain(base.updates), [[0], [1], [2, 2]])

    await storage.appendUpdate(id, bytes(3))
    assert.equal(await storage.compact(id, base, bytes(9, 9), 'Body Text'), true)
    const after = (await storage.loadState(id))!
    assert.deepEqual(plain(after.updates), [[9, 9], [3]], 'an update that arrived meanwhile is kept')
    assert.equal((await storage.getDocument(id))?.sizeBytes, 3)

    assert.equal(await storage.compact(id, base, bytes(7), 'old'), false, 'an outdated compaction changes nothing')
    assert.deepEqual(plain((await storage.loadState(id))?.updates), [[9, 9], [3]])
    assert.equal((await storage.listDocuments({ limit: 1, patterns: [id], query: 'body text' })).length, 1, 'nor the search text')
  })

  storageTest('the id of a deleted document is never used again', async (storage, id) => {
    await storage.createDocument({ id, title: 'T', state: bytes(1) })
    await storage.deleteDocument(id)
    assert.equal(await storage.createDocument({ id, title: 'T', state: bytes(2) }), null)
    assert.equal(await storage.getDocument(id), null)
    assert.equal(await storage.loadState(id), null)
  })

  storageTest('a compaction never writes into another document with the same id', async (storage, id) => {
    await storage.createDocument({ id, title: 'T', state: bytes(1) })
    const base = (await storage.loadState(id))!
    assert.equal(await storage.compact(id, { ...base, createdAt: base.createdAt - 1 }, bytes(9), 'old'), false)
    assert.deepEqual(plain((await storage.loadState(id))?.updates), [[1]])
  })

  storageTest('concurrent appends are all kept', async (storage, id) => {
    await storage.createDocument({ id, title: 'T' })
    await Promise.all(Array.from({ length: 30 }, (_, i) => storage.appendUpdate(id, bytes(i))))
    assert.equal((await storage.loadState(id))?.updates.length, 30)
  })

  storageTest('lists by access, search and page', async (storage, id) => {
    const ids = [`${id}-a`, `${id}-b`, `${id}_c`]
    for (const [i, each] of ids.entries()) await storage.createDocument({ id: each, title: `Report 100% ${i}`, text: `Needle${i}` })
    const list = async (options: object) =>
      (await storage.listDocuments({ limit: 10, patterns: [`${id}*`], ...options })).map((document) => document.id).sort()

    assert.deepEqual(await list({}), [...ids].sort())
    assert.deepEqual(await list({ patterns: [`${id}-*`] }), ids.slice(0, 2), 'an underscore is no wildcard')
    assert.deepEqual(await list({ patterns: [ids[1]] }), [ids[1]])
    assert.deepEqual(await list({ patterns: [] }), [])
    assert.deepEqual(await list({ query: 'needle1' }), [ids[1]])
    assert.deepEqual(await list({ query: '100%' }), [...ids].sort())
    assert.deepEqual(await list({ query: '%zzz' }), [])

    const seen: string[] = []
    let cursor: { updatedAt: number; id: string } | undefined
    for (;;) {
      const [document] = await storage.listDocuments({ limit: 1, patterns: [`${id}*`], cursor })
      if (!document) break
      seen.push(document.id)
      cursor = document
    }
    assert.deepEqual(seen.sort(), [...ids].sort(), 'paging visits everything once')
  })

  storageTest('versions, files and deletion', async (storage, id) => {
    await storage.createDocument({ id, title: 'T' })
    await storage.createDocument({ id: `${id}-copy`, title: 'T' })
    const version = await storage.createVersion({ documentId: id, label: null, author: 'Ada', pinned: false, state: bytes(1) })
    assert.equal(version.pinned, false)
    assert.equal((await storage.labelVersion(id, version.id, 'Final'))?.pinned, true)
    assert.equal(await storage.labelVersion('other', version.id, 'x'), null)
    assert.deepEqual([...(await storage.readVersion(id, version.id))!], [1])
    assert.equal(await storage.readVersion('other', version.id), null)
    assert.equal(await storage.lastVersionAt(id), version.createdAt)

    const file = { id: randomUUID(), name: 'a.png', type: 'image/png', size: 3 }
    await storage.addFile(id, file)
    await storage.shareFiles(id, `${id}-copy`)
    assert.deepEqual({ ...(await storage.getFile(file.id)) }, file)
    assert.deepEqual(await storage.deleteDocument(id), [], 'the copy still needs the file')
    assert.deepEqual(await storage.deleteDocument(`${id}-copy`), [file.id])
    assert.equal(await storage.getFile(file.id), null)
    assert.equal(await storage.deleteDocument(id), null)
    assert.deepEqual(await storage.listVersions(id), [])
  })

  storageTest('repeated crashes quarantine a document until released', async (storage, id) => {
    await storage.createDocument({ id, title: 'T' })
    assert.equal((await storage.recordCrash(id, 2))?.status, 'ok')
    assert.equal((await storage.recordCrash(id, 2))?.status, 'quarantined')
    const released = await storage.clearCrashes(id)
    assert.deepEqual([released?.status, released?.crashCount], ['ok', 0])
  })
}

test('sqlite: waiting for another writer blocks neither the thread nor reading', async (t) => {
  const dataDir = await tempDir(t)
  const storage = openStorage({ databaseUrl: null, dataDir })
  t.after(() => storage.close())
  await storage.migrate()
  await storage.createDocument({ id: 'a', title: 'T' })
  const other = new DatabaseSync(`${dataDir}/inkhive.db`)
  t.after(() => other.close())

  let longestPause = 0
  let last = performance.now()
  const ticking = setInterval(() => {
    longestPause = Math.max(longestPause, performance.now() - last)
    last = performance.now()
  }, 5)
  t.after(() => clearInterval(ticking))

  other.exec('BEGIN IMMEDIATE')
  let saved = false
  const saving = storage.appendUpdate('a', bytes(1)).then(() => (saved = true))
  const renaming = storage.renameDocument('a', 'New')
  await new Promise((resolve) => setTimeout(resolve, 700))
  assert.equal((await storage.getDocument('a'))?.title, 'T')
  assert.equal(saved, false)
  other.exec('ROLLBACK')
  await saving
  assert.equal((await renaming)?.title, 'New')
  assert.equal((await storage.loadState('a'))?.updates.length, 1)
  assert.ok(longestPause < 300, `the thread was blocked for ${Math.round(longestPause)} ms`)
})

test('postgres: a connection that drops during a transaction only fails that transaction', { skip: !databaseUrl }, async (t) => {
  const storage = openStorage({ databaseUrl: databaseUrl!, dataDir: '' })
  t.after(() => storage.close())
  await storage.migrate()
  const id = `doc-${randomUUID()}`
  await storage.createDocument({ id, title: 'T' })
  const admin = new pg.Client(databaseUrl)
  await admin.connect()
  t.after(() => admin.end())

  // Holds the row, so that the transaction is certainly still open when its connection goes away.
  await admin.query('BEGIN')
  await admin.query('SELECT 1 FROM documents WHERE id = $1 FOR UPDATE', [id])
  const failed = assert.rejects(storage.appendUpdate(id, bytes(1)))
  await until(async () => {
    const { rowCount } = await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pg_backend_pid() = ANY (pg_blocking_pids(pid))`,
    )
    return rowCount
  }, 'the waiting connection is cut')
  await failed
  await admin.query('ROLLBACK')
  assert.equal((await storage.appendUpdate(id, bytes(2)))?.pendingUpdates, 1)
})
