import assert from 'node:assert/strict'
import { once } from 'node:events'
import net from 'node:net'
import { test, type TestContext } from 'node:test'
import { Worker } from 'node:worker_threads'
import { openStorage, type Storage } from '../src/storage/storage.ts'
import { memoryLimits } from '../src/worker-host.ts'
import { API_SECRET, doc, endlessDocument, startServer, tempDir, type TestServer, token, until, wornDocument } from './helpers.ts'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function storageOf(t: TestContext, dataDir: string): Storage {
  const storage = openStorage({ databaseUrl: null, dataDir })
  t.after(() => storage.close())
  return storage
}

async function metric(server: TestServer, name: string): Promise<number> {
  const text = await (await fetch(`${server.url}/metrics`)).text()
  return Number(new RegExp(`^${name} (\\d+)$`, 'm').exec(text)![1])
}

/** The longest time this thread, which is the main thread of the server, did nothing else during `work`. */
async function longestPause(work: () => Promise<unknown>): Promise<number> {
  let longest = 0
  let last = performance.now()
  const tick = () => {
    longest = Math.max(longest, performance.now() - last)
    last = performance.now()
  }
  const timer = setInterval(tick, 2)
  await work()
  tick()
  clearInterval(timer)
  return longest
}

test('a crash is forgotten once the document opens, also after a restart', async (t) => {
  const dataDir = await tempDir(t)
  const storage = storageOf(t, dataDir)
  await storage.migrate()
  await storage.createDocument({ id: 'a', title: 'T' })
  await storage.recordCrash('a', 2)
  const server = await startServer(t, {}, dataDir)
  await server.connect('a', await token()).synced()
  await until(async () => (await storage.getDocument('a'))!.crashCount === 0, 'the crash is forgotten')
})

test('a full shard makes further documents wait instead of crashing', { timeout: 60_000 }, async (t) => {
  const server = await startServer(t, { shards: 1, shardMemoryMb: 100 })
  const storage = storageOf(t, server.dataDir)
  const state = wornDocument(300, 100_000)
  const ids = Array.from({ length: 8 }, (_, i) => `medium-${i}`)
  for (const id of ids) await storage.createDocument({ id, title: 'Medium', state })
  const credential = await token()
  const clients = ids.map((id) => server.connect(id, credential))
  const open = () => clients.filter((client) => client.provider.isSynced)
  await until(() => clients.every((client) => client.provider.isSynced || client.disconnects > 1), 'every client was served or sent away', 30_000)

  const first = open()
  assert.ok(first.length >= 2 && first.length < ids.length, `${first.length} documents are open`)
  assert.ok(clients.every((client) => client.refusal === null || client.refusal === 'unavailable'))
  first.forEach((client) => client.destroy())
  await until(() => clients.some((client) => !first.includes(client) && client.provider.isSynced), 'the next ones get their turn', 20_000)
  assert.equal(await metric(server, 'inkhive_shard_crashes_total'), 0)
  for (const id of ids) assert.equal((await storage.getDocument(id))!.crashCount, 0)
})

test('of several documents on a shard only the one that breaks it is set aside', { timeout: 60_000 }, async (t) => {
  const server = await startServer(t, { shards: 1, shardUnresponsiveMs: 1000 })
  const storage = storageOf(t, server.dataDir)
  await storage.createDocument({ id: 'slow', title: 'Slow', state: endlessDocument() })
  const light = await server.createDocument({ content: doc('fine') })
  const bystander = server.connect(light, await token())
  await bystander.synced()
  const client = server.connect('slow', await token())
  await until(() => client.refusal === 'quarantined', 'the slow document is set aside', 45_000)
  await until(() => bystander.provider.isSynced, 'the other document is open again')
  assert.deepEqual([(await storage.getDocument(light))!.status, (await storage.getDocument(light))!.crashCount], ['ok', 0])
})

test('a document that crashes the readers is set aside', { timeout: 60_000 }, async (t) => {
  const server = await startServer(t, { shardMemoryMb: 64 })
  const storage = storageOf(t, server.dataDir)
  await storage.createDocument({ id: 'heavy', title: 'Heavy', state: wornDocument(3000, 400_000) })
  const small = await server.createDocument({ content: doc('small') })
  await until(async () => (await server.api('GET', '/api/documents/heavy/content')).status === 423, 'it is quarantined', 45_000)
  await until(async () => (await server.api('GET', `/api/documents/${small}/content`)).status === 200, 'others can be read')
})

test('much content does not hold up the main thread', { timeout: 60_000 }, async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument()
  const text = JSON.stringify({ content: doc(...Array.from({ length: 100_000 }, (_, i) => `line ${i}`)) })
  const body = Buffer.from(text)
  // Parsing this content twice is less than converting it once, which the main thread must not do on any machine.
  const startedAt = performance.now()
  JSON.parse(text)
  JSON.parse(text)
  const limit = performance.now() - startedAt

  const headers = { authorization: `Bearer ${API_SECRET}`, 'content-type': 'application/json' }
  const url = `${server.url}/api/documents/${id}/content`
  const writing = await longestPause(async () => assert.equal((await fetch(url, { method: 'PUT', headers, body })).status, 200))
  const reading = await longestPause(async () => (await fetch(url, { headers })).arrayBuffer())
  assert.ok(writing < limit, `writing blocked it for ${Math.round(writing)} ms, the limit is ${Math.round(limit)} ms`)
  assert.ok(reading < limit, `reading blocked it for ${Math.round(reading)} ms, the limit is ${Math.round(limit)} ms`)
})

test('a thread that runs out of memory never takes the process with it', { timeout: 60_000 }, async () => {
  const workerData = wornDocument(3000, 400_000)
  // Whether it goes wrong depends on where a garbage collection happens to fall, hence the many limits.
  const limits = [40, 50, 58, 64, 72, 85, 100, 115, 130, 150, 170, 190]
  const next = async (): Promise<void> => {
    const megabytes = limits.pop()
    if (!megabytes) return
    const worker = new Worker(new URL('./decode-worker.ts', import.meta.url), { workerData, resourceLimits: memoryLimits(megabytes) })
    const [error] = await once(worker, 'error')
    assert.equal(error.code, 'ERR_WORKER_OUT_OF_MEMORY')
    return next()
  }
  await Promise.all([next(), next(), next()])
})

test('a client that does not answer cannot delay the shutdown', { timeout: 60_000 }, async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument()
  const socket = net.connect(server.app.port, '127.0.0.1')
  t.after(() => socket.destroy())
  socket.write(
    `GET /collab/${id} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Key: ${Buffer.alloc(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
  )
  await once(socket, 'data')
  await wait(100)
  const startedAt = performance.now()
  await server.app.close()
  assert.ok(performance.now() - startedAt < 5000, `it took ${Math.round(performance.now() - startedAt)} ms`)
})
