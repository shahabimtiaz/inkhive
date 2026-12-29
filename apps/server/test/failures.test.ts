import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { doc, startServer, type TestServer, token, until } from './helpers.ts'

/** Lets a test break and repair the database of a running server. */
function sabotage(t: TestContext, server: TestServer) {
  const database = new DatabaseSync(`${server.dataDir}/inkhive.db`)
  database.exec('PRAGMA busy_timeout = 5000')
  t.after(() => database.close())
  return {
    refuseSaves: () => database.exec("CREATE TRIGGER refuse BEFORE INSERT ON updates BEGIN SELECT RAISE(ABORT, 'disk full'); END"),
    allowSaves: () => database.exec('DROP TRIGGER refuse'),
    hide: (table: string) => database.exec(`ALTER TABLE ${table} RENAME TO ${table}_gone`),
    restore: (table: string) => database.exec(`ALTER TABLE ${table}_gone RENAME TO ${table}`),
    lock: () => database.exec('BEGIN IMMEDIATE'),
    unlock: () => database.exec('ROLLBACK'),
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const textOf = async (server: TestServer, id: string): Promise<string[]> =>
  (await server.api('GET', `/api/documents/${id}/content?format=text`)).body.content.split('\n')
const loadedDocuments = async (server: TestServer) => {
  const metrics = await (await fetch(`${server.url}/metrics`)).text()
  return [...metrics.matchAll(/^inkhive_documents_loaded\{.*\} (\d+)$/gm)].reduce((sum, [, count]) => sum + Number(count), 0)
}

test('an edit survives when saving fails and everybody leaves', { timeout: 40_000 }, async (t) => {
  const server = await startServer(t)
  const database = sabotage(t, server)
  const id = await server.createDocument({ content: doc('before') })
  const client = server.connect(id, await token())
  await client.synced()
  database.refuseSaves()
  client.addParagraph('important')
  await client.received('save-delayed')
  client.destroy()
  await wait(300)
  database.allowSaves()
  await until(async () => (await textOf(server, id)).includes('important'), 'the edit is saved', 15_000)
  await until(async () => (await loadedDocuments(server)) === 0, 'the document leaves the memory afterwards', 15_000)
})

test('an edit through the API survives a failing save', { timeout: 40_000 }, async (t) => {
  const server = await startServer(t)
  const database = sabotage(t, server)
  const id = await server.createDocument({ content: doc('before') })
  database.refuseSaves()
  const { status, body } = await server.api('PUT', `/api/documents/${id}/content`, { mode: 'append', content: doc('via the API') })
  assert.deepEqual([status, body.error.code], [503, 'unavailable'])
  database.allowSaves()
  await until(async () => (await textOf(server, id)).includes('via the API'), 'the edit is saved', 15_000)
})

test('unsaved edits are saved at shutdown even when an earlier save failed', { timeout: 40_000 }, async (t) => {
  const server = await startServer(t)
  const database = sabotage(t, server)
  const id = await server.createDocument()
  const client = server.connect(id, await token())
  await client.synced()
  database.refuseSaves()
  client.addParagraph('last words')
  await client.received('save-delayed')
  database.allowSaves()
  await server.app.close()
  const restarted = await startServer(t, {}, server.dataDir)
  assert.deepEqual(await textOf(restarted, id), ['last words'])
})

test('a document deleted while its edits could not be saved leaves the memory', { timeout: 40_000 }, async (t) => {
  const server = await startServer(t)
  const database = sabotage(t, server)
  const id = await server.createDocument()
  const client = server.connect(id, await token())
  await client.synced()
  database.refuseSaves()
  client.addParagraph('x')
  await client.received('save-delayed')
  client.destroy()
  await wait(200)
  assert.equal((await server.api('DELETE', `/api/documents/${id}`)).status, 204)
  await until(async () => (await loadedDocuments(server)) === 0, 'it is unloaded', 15_000)
})

test('failing saves are retried once per document, not once per attempt', { timeout: 40_000 }, async (t) => {
  const server = await startServer(t)
  const database = sabotage(t, server)
  const id = await server.createDocument()
  const client = server.connect(id, await token())
  await client.synced()
  database.refuseSaves()
  for (let i = 0; i < 15; i++) {
    client.addParagraph(`line ${i}`)
    await wait(80)
  }
  await client.received('save-delayed')
  await wait(300)
  const failures = () => client.messages.filter((message) => message.type === 'save-delayed').length
  const before = failures()
  await wait(5500)
  assert.ok(failures() - before <= 2, `${failures() - before} retries in one round`)
  database.allowSaves()
  await client.received('saved')
  assert.equal((await textOf(server, id)).length, 15)
})

test('a locked database delays saving and nothing else', { timeout: 40_000 }, async (t) => {
  // One shard and an impatient watchdog: waiting inside SQLite would get the shard killed.
  const server = await startServer(t, { shards: 1, shardUnresponsiveMs: 2000 })
  const database = sabotage(t, server)
  const ids = await Promise.all([1, 2, 3].map(() => server.createDocument({ content: doc('before') })))
  const clients = await Promise.all(ids.map(async (id) => server.connect(id, await token())))
  await Promise.all(clients.map((client) => client.synced()))
  database.lock()
  clients.forEach((client) => client.addParagraph('kept'))
  await until(() => clients.every((client) => client.provider.unsyncedChanges === 0), 'the server has the edits')
  clients.forEach((client) => client.destroy())
  const creating = server.api('POST', '/api/documents', {})
  let slowest = 0
  for (const end = Date.now() + 5000; Date.now() < end; await wait(20)) {
    const startedAt = performance.now()
    assert.equal((await fetch(`${server.url}/health`)).status, 200)
    slowest = Math.max(slowest, performance.now() - startedAt)
  }
  database.unlock()
  assert.ok(slowest < 500, `the server was frozen for ${Math.round(slowest)} ms`)
  assert.equal((await creating).status, 201)
  for (const id of ids) await until(async () => (await textOf(server, id)).includes('kept'), 'the edit is saved', 15_000)
  assert.match(await (await fetch(`${server.url}/metrics`)).text(), /inkhive_shard_crashes_total 0/)
})

test('a storage problem while connecting is temporary, not a refusal', async (t) => {
  const server = await startServer(t)
  const database = sabotage(t, server)
  const id = await server.createDocument({ content: doc('before') })
  const early = server.connect(id, await token())
  await early.synced()
  database.hide('documents')
  const late = server.connect(id, await token())
  await until(() => late.disconnects > 1, 'the client is turned away and tries again')
  assert.ok(late.refusal === null || late.refusal === 'unavailable', `told ${late.refusal}`)
  assert.equal(late.provider.isSynced, false)
  assert.equal(early.disconnects, 0, 'people who are already connected stay connected')
  database.restore('documents')
  await late.synced()
})

test('reading waits for a save that is under way', { timeout: 40_000 }, async (t) => {
  const server = await startServer(t)
  const database = sabotage(t, server)
  const id = await server.createDocument({ content: doc('before') })
  const [writer, watcher] = [server.connect(id, await token()), server.connect(id, await token())]
  await Promise.all([writer.synced(), watcher.synced()])
  database.lock()
  writer.addParagraph('new')
  await until(() => watcher.text.includes('new'), 'the server has the edit')
  await wait(200) // Longer than the debounce, so the save has started.
  const reading = textOf(server, id)
  await wait(300)
  database.unlock()
  assert.deepEqual(await reading, ['before', 'new'])
})

test('an edit through the API succeeds while others are typing', async (t) => {
  const server = await startServer(t)
  const database = sabotage(t, server)
  const id = await server.createDocument()
  const client = server.connect(id, await token())
  await client.synced()
  database.lock()
  const editing = server.api('PUT', `/api/documents/${id}/content`, { mode: 'append', content: doc('api') })
  await until(() => client.text.includes('api'), 'the edit is applied')
  const typing = setInterval(() => client.addParagraph('x'), 1)
  t.after(() => clearInterval(typing))
  await wait(100)
  database.unlock()
  assert.equal((await editing).status, 200)
})

test('"saved" is only said when nothing is left to save', { timeout: 40_000 }, async (t) => {
  const server = await startServer(t)
  const database = sabotage(t, server)
  const id = await server.createDocument()
  const client = server.connect(id, await token())
  await client.synced()
  const saved = () => client.messages.filter((message) => message.type === 'saved').length

  database.lock()
  client.addParagraph('first')
  await until(() => client.provider.unsyncedChanges === 0, 'the first edit has arrived')
  await wait(200) // The save of the first edit is waiting for the lock now.
  // Keeps arriving faster than the debounce, so there is always an edit that no finished save contains.
  const typing = setInterval(() => client.addParagraph('more'), 10)
  await wait(100)
  database.unlock()
  await wait(100)
  const whileTyping = saved()
  clearInterval(typing)
  await until(() => saved() > whileTyping, 'the last edit is reported as saved')
  assert.equal(whileTyping, 0)
})
