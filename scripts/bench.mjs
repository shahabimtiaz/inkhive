// Measures how the server copes with a document that is expensive to load.
//   npm run bench -- [paragraphs=2000] [edits=60000] [clients=25]
import { fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [paragraphs, edits, clientCount] = [2000, 60_000, 25].map((fallback, i) => Number(process.argv[i + 2] ?? fallback))
const serverDir = fileURLToPath(new URL('../apps/server/', import.meta.url))
const load = (name) => import(createRequire(serverDir).resolve(name))
const Y = await load('yjs')
const { HocuspocusProvider, HocuspocusProviderWebsocket } = await load('@hocuspocus/provider')

function wornDocument() {
  const document = new Y.Doc()
  const texts = Array.from({ length: paragraphs }, () => new Y.XmlText('lorem ipsum dolor sit amet '.repeat(6)))
  document.transact(() => {
    document.getXmlFragment('default').push(
      texts.map((text) => {
        const element = new Y.XmlElement('paragraph')
        element.insert(0, [text])
        return element
      }),
    )
  })
  let seed = 7
  const random = (below) => (seed = (seed * 16807) % 2147483647) % below
  document.transact(() => {
    for (let i = 0; i < edits; i++) {
      const text = texts[random(paragraphs)]
      const position = random(text.length)
      if (random(10) < 7) text.insert(position, 'x')
      else text.delete(position, 1)
    }
  })
  return Y.encodeStateAsUpdate(document)
}

const dataDir = await mkdtemp(path.join(tmpdir(), 'inkhive-bench-'))
const secret = randomBytes(32).toString('hex')
const port = 8000 + Math.floor(Math.random() * 1000) + 500
const server = fork(path.join(serverDir, 'src/main.ts'), {
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, JWT_SECRET: secret, API_SECRET: secret },
  stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  execArgv: ['--no-warnings'],
})
const url = `http://127.0.0.1:${port}`
const headers = { authorization: `Bearer ${secret}` }

const cpuSeconds = async () => Number(/^inkhive_cpu_seconds_total (\S+)/m.exec(await (await fetch(`${url}/metrics`)).text())[1])

// Runs in its own process, so that decoding in this one does not distort the measurement.
const probe = fork(fileURLToPath(new URL('./bench-probe.mjs', import.meta.url)), [`${url}/health`])
const slowestHealthCheck = () =>
  new Promise((resolve) => {
    probe.once('message', resolve)
    probe.send('report')
  })

async function openWith(count, id, preload) {
  const connections = []
  const opened = Array.from({ length: count }, async () => {
    const startedAt = performance.now()
    const document = new Y.Doc()
    if (preload) {
      const frame = Buffer.from(await (await fetch(`${url}/api/documents/${id}/state`, { headers })).arrayBuffer())
      document.transact(() => {
        for (let offset = 0; offset < frame.length; ) {
          const length = frame.readUInt32BE(offset)
          Y.applyUpdate(document, frame.subarray(offset + 4, offset + 4 + length))
          offset += 4 + length
        }
      })
    }
    const visibleAfter = preload ? performance.now() - startedAt : null
    const websocketProvider = new HocuspocusProviderWebsocket({ url: `ws://127.0.0.1:${port}/collab/${id}` })
    await new Promise((resolve) => {
      const provider = new HocuspocusProvider({ websocketProvider, name: id, document, token: secret, onSynced: () => resolve() })
      provider.attach()
      connections.push(() => (provider.destroy(), websocketProvider.destroy()))
    })
    if (document.getXmlFragment('default').length !== paragraphs) throw new Error('A client got an incomplete document')
    return visibleAfter ?? performance.now() - startedAt
  })
  const times = await Promise.all(opened)
  connections.forEach((close) => close())
  return Math.max(...times)
}

try {
  while (!(await fetch(`${url}/ready`).then((r) => r.ok, () => false))) await new Promise((r) => setTimeout(r, 50))
  const state = wornDocument()
  console.log(`Document: ${paragraphs} paragraphs, ${edits} scattered edits, ${Math.round(state.byteLength / 1024)} KB\n`)
  const rows = []
  for (const [name, count, preload] of [
    ['1 client, plain provider', 1, false],
    ['1 client, stored state first', 1, true],
    [`${clientCount} clients, plain provider`, clientCount, false],
    [`${clientCount} clients, stored state first`, clientCount, true],
  ]) {
    const id = `bench-${rows.length}`
    await fetch(`${url}/api/documents`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ id }) })
    const response = await fetch(`${url}/api/documents/${id}/state`, { method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: state })
    if (!response.ok) throw new Error(await response.text())
    await new Promise((r) => setTimeout(r, 1500)) // let the document unload and compact
    await slowestHealthCheck()
    const cpuBefore = await cpuSeconds()
    const slowest = await openWith(count, id, preload)
    rows.push({
      scenario: name,
      'server CPU (ms)': Math.round((await cpuSeconds() - cpuBefore) * 1000),
      'slowest /health (ms)': Math.round(await slowestHealthCheck()),
      // Many clients in one process wait for each other, which says nothing about real ones.
      'content visible (ms)': count === 1 ? Math.round(slowest) : '-',
    })
  }
  console.table(rows)
} finally {
  probe.kill()
  server.kill()
  await new Promise((resolve) => server.once('exit', resolve))
  await rm(dataDir, { recursive: true, force: true })
}
process.exit()
