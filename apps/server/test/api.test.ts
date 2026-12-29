import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import * as Y from 'yjs'
import { API_SECRET, doc, PASSWORD, startServer, token, until, wornDocument } from './helpers.ts'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

test('a prefix does not match ids that differ in upper and lower case', async (t) => {
  const { api } = await startServer(t)
  for (const id of ['team-a', 'TEAM-secret', 'team_b']) await api('POST', '/api/documents', { id })
  const list = await api('GET', '/api/documents', undefined, await token({ allowedDocumentNames: ['team-*'] }))
  assert.deepEqual(list.body.documents.map((document: { id: string }) => document.id), ['team-a'])
})

test('documents can be created, read, renamed, copied and deleted', async (t) => {
  const { api } = await startServer(t)
  const created = await api('POST', '/api/documents', { title: '  Notes  ', content: doc('hello', 'world') })
  assert.equal(created.status, 201)
  assert.equal(created.body.title, 'Notes')
  assert.equal(created.body.access, 'write')
  const route = `/api/documents/${created.body.id}`

  assert.deepEqual((await api('GET', `${route}/content`)).body.content, doc('hello', 'world'))
  assert.equal((await api('PATCH', route, { title: 'Renamed' })).body.title, 'Renamed')
  const copy = await api('POST', `${route}/duplicate`)
  assert.equal(copy.body.title, 'Renamed (copy)')
  assert.equal((await api('GET', `/api/documents/${copy.body.id}/content?format=text`)).body.content, 'hello\nworld')

  assert.equal((await api('DELETE', route)).status, 204)
  assert.equal((await api('GET', route)).status, 404)
  assert.equal((await api('DELETE', route)).status, 404)
  // Somebody may still have an offline copy, which would be merged into a new document with this id.
  const again = await api('POST', '/api/documents', { id: created.body.id })
  assert.deepEqual([again.status, again.body.error?.code], [409, 'conflict'])
  assert.equal((await api('GET', `/api/documents/${copy.body.id}/content`)).status, 200)
})

test('bad requests get a clear answer', async (t) => {
  const { api, url } = await startServer(t)
  await api('POST', '/api/documents', { id: 'taken' })
  const cases: [string, string, unknown, number, string][] = [
    ['POST', '/api/documents', { id: 'taken' }, 409, 'conflict'],
    ['POST', '/api/documents', { id: '../etc' }, 400, 'bad_request'],
    ['POST', '/api/documents', { title: 5, extra: 1 }, 400, 'bad_request'],
    ['POST', '/api/documents', { title: 'x'.repeat(301) }, 400, 'bad_request'],
    ['POST', '/api/documents', { content: { type: 'paragraph' } }, 400, 'bad_request'],
    ['PUT', '/api/documents/taken/content', { content: { type: 'doc', content: [{}] } }, 400, 'bad_request'],
    ['PUT', '/api/documents/taken/content', {}, 400, 'bad_request'],
    ['POST', '/api/documents/taken/state', new Uint8Array([1, 2, 3, 4]), 400, 'bad_request'],
    ['GET', '/api/documents?cursor=nonsense', undefined, 400, 'bad_request'],
    ['GET', '/api/documents?limit=0', undefined, 400, 'bad_request'],
    ['GET', '/api/documents/taken/versions/none/content', undefined, 404, 'not_found'],
    ['PATCH', '/api/documents/taken/versions/none', { label: ' ' }, 400, 'bad_request'],
    ['GET', '/api/nothing', undefined, 404, 'not_found'],
  ]
  for (const [method, route, body, status, code] of cases) {
    const response = await api(method, route, body)
    assert.deepEqual([response.status, response.body.error?.code], [status, code], `${method} ${route}`)
  }
  const invalidJson = await fetch(`${url}/api/documents`, {
    method: 'POST',
    headers: { authorization: `Bearer ${API_SECRET}`, 'content-type': 'application/json' },
    body: '{',
  })
  assert.equal(invalidJson.status, 400)
})

test('tokens only see what they may see', async (t) => {
  const { api, url } = await startServer(t)
  for (const id of ['team-a', 'team-b', 'other']) await api('POST', '/api/documents', { id, content: doc(id) })
  const member = await token({ allowedDocumentNames: ['team-a'], readonlyDocumentNames: ['team-b'] })
  const as = async (method: string, route: string, body?: unknown) => (await api(method, route, body, member)).status

  const list = (await api('GET', '/api/documents', undefined, member)).body.documents
  assert.deepEqual(list.map((d: any) => [d.id, d.access]).sort(), [['team-a', 'write'], ['team-b', 'read']])
  assert.equal(await as('GET', '/api/documents/other'), 404)
  assert.equal(await as('GET', '/api/documents/team-b/content'), 200)
  for (const [method, route, body] of [
    ['PUT', 'team-b/content', { content: doc('x') }],
    ['PATCH', 'team-b', { title: 'x' }],
    ['DELETE', 'team-b', undefined],
    ['POST', 'team-b/versions', {}],
    ['POST', 'team-a/release', undefined],
    ['POST', 'team-a/duplicate', undefined],
  ] as const) {
    assert.equal(await as(method, `/api/documents/${route}`, body), 403, `${method} ${route}`)
  }
  assert.equal(await as('POST', '/api/documents', {}), 403)
  assert.equal((await fetch(`${url}/api/documents`)).status, 401)
  assert.equal((await api('GET', '/api/documents', undefined, 'wrong')).status, 401)
})

test('pages through documents', async (t) => {
  const { api } = await startServer(t)
  for (let i = 0; i < 5; i++) await api('POST', '/api/documents', { title: `Doc ${i}` })
  const titles: string[] = []
  let cursor: string | null = null
  do {
    const { body }: any = await api('GET', `/api/documents?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
    titles.push(...body.documents.map((d: any) => d.title))
    cursor = body.nextCursor
  } while (cursor)
  assert.deepEqual(titles.sort(), ['Doc 0', 'Doc 1', 'Doc 2', 'Doc 3', 'Doc 4'])
})

test('login gives a working token and slows down guessing', async (t) => {
  const { api } = await startServer(t)
  assert.equal((await api('GET', '/api/config')).body.loginEnabled, true)
  const login = await api('POST', '/api/login', { name: ' Ada ', password: PASSWORD })
  assert.equal(login.body.user.name, 'Ada')
  assert.equal((await api('GET', '/api/me', undefined, login.body.token)).body.user.id, login.body.user.id)

  const statuses: number[] = []
  for (let i = 0; i < 12; i++) statuses.push((await api('POST', '/api/login', { name: 'x', password: `guess ${i}` })).status)
  assert.equal(statuses[0], 401)
  assert.equal(statuses.at(-1), 429)

  const closed = await startServer(t, { workspacePassword: null })
  assert.equal((await closed.api('POST', '/api/login', { name: 'x', password: '' })).status, 403)
})

test('images are stored, served safely and removed with the last document', async (t) => {
  const { api, url } = await startServer(t, { maxUploadBytes: 1000 })
  await api('POST', '/api/documents', { id: 'a' })
  const upload = async (bytes: Uint8Array, name = 'pic.png') => {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name)
    const response = await fetch(`${url}/api/documents/a/files`, { method: 'POST', headers: { authorization: `Bearer ${API_SECRET}` }, body: form })
    return { status: response.status, body: (await response.json()) as any }
  }
  const { status, body } = await upload(PNG)
  assert.equal(status, 201)
  const image = await fetch(url + body.url)
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), PNG)
  assert.equal(image.headers.get('content-type'), 'image/png')
  assert.match(image.headers.get('content-security-policy')!, /sandbox/)

  assert.equal((await upload(Buffer.from('<svg onload=alert(1)>'))).status, 415)
  assert.equal((await upload(Buffer.concat([PNG, Buffer.alloc(2000)]))).status, 413)
  assert.equal((await fetch(`${url}/api/files/..%2f..%2finkhive.db`)).status, 404)

  const copy = (await api('POST', '/api/documents/a/duplicate')).body
  await api('DELETE', '/api/documents/a')
  assert.equal((await fetch(url + body.url)).status, 200)
  await api('DELETE', `/api/documents/${copy.id}`)
  assert.equal((await fetch(url + body.url)).status, 404)
})

test('existing Yjs documents can be imported in both encodings', async (t) => {
  const { api } = await startServer(t)
  const state = wornDocument(10, 100)
  const source = new Y.Doc()
  Y.applyUpdate(source, state)
  for (const [encoding, body] of [['v1', state], ['v2', Y.encodeStateAsUpdateV2(source)]] as const) {
    const { id } = (await api('POST', '/api/documents', {})).body
    assert.equal((await api('POST', `/api/documents/${id}/state?encoding=${encoding}`, body)).status, 200)
    assert.equal((await api('GET', `/api/documents/${id}/content`)).body.content.content.length, 10)
  }
})

test('webhooks are signed and retried', { timeout: 30_000 }, async (t) => {
  const secret = 'a-long-webhook-secret'
  const events: any[] = []
  let failures = 1
  const receiver = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    assert.equal(request.headers['x-inkhive-signature'], `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`)
    if (failures-- > 0) return response.writeHead(500).end()
    events.push(JSON.parse(body.toString()))
    response.end()
  }).listen(0, '127.0.0.1')
  t.after(() => receiver.close())
  await until(() => receiver.address(), 'the receiver listens')
  const { api } = await startServer(t, {
    webhookUrl: `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`,
    webhookSecret: secret,
  })
  await api('POST', '/api/documents', { id: 'hooked' })
  await until(() => events.some((event) => event.event === 'document.created'), 'the event arrives on the second try')
  await api('PUT', '/api/documents/hooked/content', { content: doc('x') })
  await until(() => events.some((event) => event.event === 'document.updated'), 'the update is reported')
})

test('health, readiness and metrics are public', async (t) => {
  const { url } = await startServer(t)
  assert.equal((await fetch(`${url}/health`)).status, 200)
  assert.equal((await fetch(`${url}/ready`)).status, 200)
  assert.match(await (await fetch(`${url}/metrics`)).text(), /inkhive_connections 0/)
})

test('faking the client address does not get around the login limit', async (t) => {
  const server = await startServer(t, { trustProxy: 1 })
  const statuses = new Set<number>()
  for (let i = 0; i < 15; i++) {
    const response = await fetch(`${server.url}/api/login`, {
      method: 'POST',
      // A proxy adds the real address at the end, behind whatever the client sent.
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${i}, 203.0.113.9` },
      body: JSON.stringify({ name: 'Eve', password: 'guess' }),
    })
    statuses.add(response.status)
  }
  assert.deepEqual([...statuses], [401, 429])
})

test('a token may list many documents', async (t) => {
  const server = await startServer(t)
  const id = await server.createDocument({ id: 'd1199' })
  await server.createDocument({ id: 'other' })
  const credential = await token({ allowedDocumentNames: Array.from({ length: 1200 }, (_, i) => (i % 2 ? `d${i}` : `p${i}*`)) })
  const { status, body } = await server.api('GET', '/api/documents', undefined, credential)
  assert.equal(status, 200)
  assert.deepEqual(body.documents.map((document: { id: string }) => document.id), [id])
})

test('a heavy request does not hold up reading other documents', async (t) => {
  const server = await startServer(t)
  const small = await server.createDocument({ content: doc('small') })
  const startedAt = performance.now()
  let heavyMs = 0
  const heavy = server
    .createDocument({ content: doc(...Array.from({ length: 60_000 }, (_, i) => `line ${i}`)) })
    .then(() => (heavyMs = performance.now() - startedAt))
  let longestRead = 0
  while (!heavyMs) {
    const readAt = performance.now()
    assert.equal((await server.api('GET', `/api/documents/${small}/content`)).status, 200)
    longestRead = Math.max(longestRead, performance.now() - readAt)
  }
  await heavy
  // Waiting for the same thread would take nearly as long as the heavy request itself.
  assert.ok(longestRead < heavyMs / 2, `a read took ${Math.round(longestRead)} of ${Math.round(heavyMs)} ms`)
})
