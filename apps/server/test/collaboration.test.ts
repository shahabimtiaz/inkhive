import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import * as Y from 'yjs'
import { applyUpdates } from '../src/content/state.ts'
import { openStorage } from '../src/storage/storage.ts'
import { API_SECRET, doc, endlessDocument, startServer, tempDir, TestClient, token, until, wornDocument } from './helpers.ts'

test('edits reach other clients and survive a restart', async (t) => {
  const dataDir = await tempDir(t)
  const server = await startServer(t, {}, dataDir)
  const id = await server.createDocument({ content: doc('first') })
  const [a, b] = [server.connect(id, await token()), server.connect(id, await token())]
  await Promise.all([a.synced(), b.synced()])
  assert.deepEqual(b.text, ['first'])

  a.addParagraph('from a')
  b.addParagraph('from b')
  await until(() => a.text.length === 3 && b.text.length === 3, 'both clients have everything')
  assert.deepEqual(a.text, b.text)
  await a.received('saved')

  // Typed right before the shutdown, so it is not saved yet.
  a.addParagraph('last words')
  await until(() => b.text.length === 4, 'the last edit arrives')
  await server.app.close()

  const restarted = await startServer(t, {}, dataDir)
  const { body } = await restarted.api('GET', `/api/documents/${id}/content?format=text`)
  assert.equal(body.content.split('\n').length, 4)
  assert.match(body.content, /last words/)
})

test('a failing read never shows or saves a blank document', async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument({ content: doc('precious', 'content') })
  const database = new DatabaseSync(`${server.dataDir}/inkhive.db`)
  database.exec('ALTER TABLE snapshots RENAME TO snapshots_gone')

  const client = server.connect(id, await token())
  await until(() => client.disconnects > 1, 'the client is turned away and tries again')
  assert.equal(client.provider.isSynced, false, 'the client is never told that an empty document is the real one')
  assert.equal((await server.api('GET', `/api/documents/${id}/state`)).status, 500)

  client.addParagraph('typed while the storage was down')
  database.exec('ALTER TABLE snapshots_gone RENAME TO snapshots')
  database.close()
  await client.synced()
  await client.received('saved')
  const { body } = await server.api('GET', `/api/documents/${id}/content?format=text`)
  assert.deepEqual(body.content.split('\n').sort(), ['content', 'precious', 'typed while the storage was down'])
})

test('a failing write is retried until it works', { timeout: 30_000 }, async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument()
  const client = server.connect(id, await token())
  await client.synced()
  const database = new DatabaseSync(`${server.dataDir}/inkhive.db`)
  database.exec('ALTER TABLE updates RENAME TO updates_gone')
  client.addParagraph('important')
  await client.received('save-delayed')
  database.exec('ALTER TABLE updates_gone RENAME TO updates')
  database.close()
  await client.received('saved')
  assert.equal((await server.api('GET', `/api/documents/${id}/content?format=text`)).body.content, 'important')
})

test('access is enforced', async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument({ id: 'private', content: doc('secret') })
  const refusal = async (documentId: string, credential: string) => {
    const client = server.connect(documentId, credential)
    await until(() => client.refusal, 'the client is refused')
    assert.equal(client.fragment.length, 0)
    return client.refusal
  }
  assert.equal(await refusal(id, 'garbage'), 'unauthorized')
  assert.equal(await refusal(id, await token({ allowedDocumentNames: ['other'] })), 'forbidden')
  assert.equal(await refusal('missing', await token()), 'not-found')

  // The id in the URL decides about routing, so a different name inside must be refused.
  const crossed = new TestClient(server.app.port, id, await token(), new Y.Doc(), 'other')
  t.after(() => crossed.destroy())
  await until(() => crossed.refusal, 'the crossed client is refused')
  assert.equal(crossed.refusal, 'forbidden')
})

test('readers cannot write', async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument({ content: doc('original') })
  const reader = server.connect(id, await token({ readonlyDocumentNames: ['*'] }))
  const writer = server.connect(id, await token())
  await Promise.all([reader.synced(), writer.synced()])
  reader.addParagraph('vandalism')
  writer.addParagraph('fine')
  await until(() => reader.text.includes('fine'), 'the writer is heard')
  assert.deepEqual(writer.text, ['original', 'fine'])
})

test('nobody can pose as somebody else', async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument()
  const ada = server.connect(id, await token())
  await ada.synced()
  ada.provider.setAwarenessField('user', { id: 'user-1', name: 'Ada', color: 'red' })

  const claims = { sub: 'user-2', name: 'Bob', readonlyDocumentNames: ['*'] }
  const bob = server.connect(id, await token(claims))
  await bob.synced()
  bob.provider.setAwarenessField('user', { id: 'admin', name: 'Site Owner', color: 'blue' })

  // Uses the client id of Ada, to replace her presence.
  const twin = new Y.Doc()
  twin.clientID = ada.document.clientID
  const impostor = server.connect(id, await token(claims), twin)
  await impostor.synced()
  for (let i = 0; i < 5; i++) impostor.provider.setAwarenessField('user', { id: 'user-1', name: 'Fake Ada' })

  const watcher = server.connect(id, await token({ sub: 'user-3', name: 'Cleo', allowedDocumentNames: ['*'] }))
  await watcher.synced()
  const seen = (client: number) => watcher.provider.awareness!.getStates().get(client)?.user
  await until(() => seen(bob.document.clientID) && seen(ada.document.clientID), 'both are visible')
  assert.deepEqual(seen(bob.document.clientID), { id: 'user-2', name: 'Bob', color: 'blue' })
  assert.deepEqual(seen(ada.document.clientID), { id: 'user-1', name: 'Ada', color: 'red' })

  impostor.provider.awareness!.setLocalState(null)
  bob.provider.setAwarenessField('user', { color: 'green' })
  await until(() => seen(bob.document.clientID)?.color === 'green', 'the later change arrives')
  assert.equal(seen(ada.document.clientID)?.name, 'Ada')
})

test('a connection ends when its token expires', { timeout: 40_000 }, async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument()
  const client = server.connect(id, await token({ allowedDocumentNames: ['*'], exp: Math.floor(Date.now() / 1000) + 2 }))
  await client.synced()
  await until(() => client.refusal === 'unauthorized', 'the client is asked for a new token', 30_000)
})

test('deleting a document disconnects editors for good', async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument({ content: doc('x') })
  const client = server.connect(id, await token())
  await client.synced()
  client.addParagraph('unsaved')
  assert.equal((await server.api('DELETE', `/api/documents/${id}`)).status, 204)
  await client.received('deleted')
  await until(() => client.refusal === 'not-found', 'reconnecting is refused')
  assert.equal((await server.api('GET', `/api/documents/${id}`)).status, 404)
})

test('edits and restores through the API reach open editors', async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument({ content: doc('one', 'two') })
  const client = server.connect(id, await token())
  await client.synced()
  const version = (await server.api('POST', `/api/documents/${id}/versions`, { label: 'Draft' })).body

  assert.equal((await server.api('PUT', `/api/documents/${id}/content`, { content: doc('one', 'changed') })).status, 200)
  await until(() => client.text.join() === 'one,changed', 'the replacement arrives')
  await server.api('PUT', `/api/documents/${id}/content`, { content: doc('three'), mode: 'append' })
  await until(() => client.text.join() === 'one,changed,three', 'the addition arrives')

  const restore = await server.api('POST', `/api/documents/${id}/versions/${version.id}/restore`)
  await client.received('restored')
  await until(() => client.text.join() === 'one,two', 'the old content is back')
  const backup = await server.api('GET', `/api/documents/${id}/versions/${restore.body.backupVersionId}/content`)
  assert.equal(backup.body.content.content.length, 3)

  client.addParagraph('still editable')
  await until(async () => {
    const { body } = await server.api('GET', `/api/documents/${id}/content?format=text`)
    return body.content === 'one\ntwo\nstill editable'
  }, 'editing goes on after a restore')
})

test('many saves are compacted without losing anything', async (t) => {
  const server = await startServer(t, { storeDebounceMs: 5, compactAfterUpdates: 5 })
  const id = await server.createDocument()
  const client = server.connect(id, await token())
  await client.synced()
  for (let i = 0; i < 40; i++) {
    client.addParagraph(`line ${i}`)
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  await until(() => client.provider.unsyncedChanges === 0, 'everything is sent')
  client.destroy()

  const storage = openStorage({ databaseUrl: null, dataDir: server.dataDir })
  t.after(() => storage.close())
  const text = async () => (await server.api('GET', `/api/documents/${id}/content?format=text`)).body.content
  await until(async () => (await text()).endsWith('line 39'), 'the last edit is saved')
  await until(async () => (await storage.loadState(id))!.updates.length === 1, 'the log is merged after the last editor left')
  assert.equal(await text(), Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n'))
  assert.equal((await server.api('GET', '/api/documents?query=line%2039')).body.documents.length, 1, 'the text is searchable')
})

test('a client with the stored state only receives what is missing', async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument()
  const state = wornDocument(300, 5000)
  assert.equal((await server.api('POST', `/api/documents/${id}/state`, state)).status, 200)

  const response = await fetch(`${server.url}/api/documents/${id}/state`, { headers: { authorization: `Bearer ${API_SECRET}` } })
  const frame = Buffer.from(await response.arrayBuffer())
  const updates: Uint8Array[] = []
  for (let offset = 0; offset < frame.length; ) {
    const length = frame.readUInt32BE(offset)
    updates.push(frame.subarray(offset + 4, offset + 4 + length))
    offset += 4 + length
  }
  const prepared = new Y.Doc()
  applyUpdates(prepared, updates)
  assert.equal(prepared.getXmlFragment('default').length, 300)

  let received = 0
  const client = server.connect(id, await token(), prepared)
  client.socket.on('message', (event: { data: ArrayBuffer }) => (received += event.data.byteLength))
  await client.synced()
  assert.ok(received < state.byteLength / 5, `received ${received} of ${state.byteLength} bytes`)
})

test('a document that crashes its shard is quarantined and the rest keeps working', { timeout: 60_000 }, async (t) => {
  // Too little memory for the heavy document, which is how a real one takes a server down.
  const server = await startServer(t, { shardMemoryMb: 64, shards: 2, quarantineAfter: 2 })
  const storage = openStorage({ databaseUrl: null, dataDir: server.dataDir })
  t.after(() => storage.close())
  const heavy = 'heavy'
  await storage.createDocument({ id: heavy, title: 'Heavy', state: wornDocument(3000, 400_000) })

  const healthy = await server.createDocument({ id: 'light', content: doc('fine') })
  const bystander = server.connect(healthy, await token())
  await bystander.synced()

  const client = server.connect(heavy, await token())
  await until(() => client.refusal === 'quarantined', 'the document is quarantined', 40_000)
  assert.equal((await fetch(`${server.url}/health`)).status, 200)
  assert.equal((await server.api('GET', `/api/documents/${heavy}`)).body.status, 'quarantined')
  assert.equal((await server.api('GET', `/api/documents/${heavy}/content`)).status, 423)

  bystander.addParagraph('still here')
  await until(async () => {
    const { body } = await server.api('GET', `/api/documents/${healthy}/content?format=text`)
    return body.content === 'fine\nstill here'
  }, 'the other document can still be edited')

  assert.equal((await storage.loadState(heavy))!.updates.length, 1, 'the stored document is untouched')
  assert.equal((await server.api('POST', `/api/documents/${heavy}/release`)).body.status, 'ok')
})

test('a stuck shard is replaced', { timeout: 40_000 }, async (t) => {
  const server = await startServer(t, { shardUnresponsiveMs: 1000, shards: 2, quarantineAfter: 1 })
  const storage = openStorage({ databaseUrl: null, dataDir: server.dataDir })
  t.after(() => storage.close())
  await storage.createDocument({ id: 'slow', title: 'Slow', state: endlessDocument() })
  const client = server.connect('slow', await token())
  await until(() => client.refusal === 'quarantined', 'the slow document is set aside', 30_000)
  await until(async () => (await fetch(`${server.url}/ready`)).status === 200, 'the shard is back')
})
