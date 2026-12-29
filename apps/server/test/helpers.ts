import { rmSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { TestContext } from 'node:test'
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import { SignJWT } from 'jose'
import * as Y from 'yjs'
import { type App, startApp } from '../src/app.ts'
import { type Config, loadConfig } from '../src/config.ts'

export const JWT_SECRET = 'test-jwt-secret-that-is-long-enough!'
export const API_SECRET = 'test-api-secret-that-is-long-enough!'
export const PASSWORD = 'correct horse'

const tempDirs: string[] = []
// Not after each test: Windows refuses to delete a database that is still open, and servers close later.
process.on('exit', () => {
  for (const directory of tempDirs) rmSync(directory, { recursive: true, force: true, maxRetries: 5 })
})

export async function tempDir(_t: TestContext): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'inkhive-test-'))
  tempDirs.push(directory)
  return directory
}

export function testConfig(dataDir: string, overrides: Partial<Config> = {}): Config {
  const config = loadConfig({
    PORT: '0',
    HOST: '127.0.0.1',
    DATA_DIR: dataDir,
    JWT_SECRET,
    API_SECRET,
    WORKSPACE_PASSWORD: PASSWORD,
    SHARDS: '2',
    STORE_DEBOUNCE_MS: '50',
    LOG_LEVEL: process.env.TEST_LOGS ? 'info' : 'silent',
  })
  return { ...config, ...overrides }
}

export interface TestServer {
  app: App
  dataDir: string
  url: string
  api<T = any>(method: string, path: string, body?: unknown, credential?: string): Promise<{ status: number; body: T }>
  createDocument(input?: object): Promise<string>
  connect(documentId: string, token: string, document?: Y.Doc): TestClient
}

export async function startServer(t: TestContext, overrides: Partial<Config> = {}, dataDir?: string): Promise<TestServer> {
  const directory = dataDir ?? (await tempDir(t))
  const app = await startApp(testConfig(directory, overrides))
  const url = `http://127.0.0.1:${app.port}`
  const clients: TestClient[] = []
  t.after(async () => {
    clients.forEach((client) => client.destroy())
    await app.close()
  })

  const api: TestServer['api'] = async (method, route, body, credential = API_SECRET) => {
    const response = await fetch(url + route, {
      method,
      headers: {
        authorization: `Bearer ${credential}`,
        ...(body === undefined ? {} : { 'content-type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json' }),
      },
      body: body === undefined ? undefined : body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body),
    })
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : undefined }
  }
  return {
    app,
    dataDir: directory,
    url,
    api,
    async createDocument(input = {}) {
      const { status, body } = await api('POST', '/api/documents', input)
      if (status !== 201) throw new Error(`Could not create a document: ${JSON.stringify(body)}`)
      return body.id
    },
    connect(documentId, token, document) {
      const client = new TestClient(app.port, documentId, token, document)
      clients.push(client)
      return client
    },
  }
}

export function token(claims: Record<string, unknown> = { allowedDocumentNames: ['*'] }, secret = JWT_SECRET): Promise<string> {
  return new SignJWT({ sub: 'user-1', name: 'Ada', ...claims })
    .setProtectedHeader({ alg: 'HS256' })
    .sign(new TextEncoder().encode(secret))
}

export async function until(condition: () => unknown, what: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting until ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
}

export class TestClient {
  readonly document: Y.Doc
  readonly provider: HocuspocusProvider
  readonly socket: HocuspocusProviderWebsocket
  readonly messages: { type: string }[] = []
  refusal: string | null = null
  disconnects = 0

  constructor(port: number, documentId: string, credential: string, document = new Y.Doc(), route = documentId) {
    this.document = document
    this.socket = new HocuspocusProviderWebsocket({
      url: `ws://127.0.0.1:${port}/collab/${encodeURIComponent(route)}`,
      delay: 100,
      minDelay: 50,
      maxDelay: 500,
      onDisconnect: () => this.disconnects++,
    })
    this.provider = new HocuspocusProvider({
      websocketProvider: this.socket,
      name: documentId,
      document,
      token: credential,
      onAuthenticationFailed: ({ reason }) => (this.refusal = reason),
      onStateless: ({ payload }) => this.messages.push(JSON.parse(payload)),
    })
    this.provider.attach()
  }

  synced = () => until(() => this.provider.isSynced, 'the client is synced')
  received = (type: string) => until(() => this.messages.some((message) => message.type === type), `"${type}" arrives`)
  get fragment() {
    return this.document.getXmlFragment('default')
  }
  get text() {
    return this.fragment.toArray().map((block) => String((block as Y.XmlElement).get(0) ?? ''))
  }
  addParagraph(text: string) {
    const paragraph = new Y.XmlElement('paragraph')
    paragraph.insert(0, [new Y.XmlText(text)])
    this.fragment.push([paragraph])
  }
  destroy() {
    this.provider.destroy()
    this.socket.destroy()
    this.document.destroy()
  }
}

export const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
export const doc = (...texts: string[]) => ({ type: 'doc', content: texts.map(paragraph) })

/** A document with the scars of long use: many tiny scattered edits, which is what makes Yjs slow to load. */
export function wornDocument(paragraphs: number, edits: number): Uint8Array {
  const document = new Y.Doc()
  const fragment = document.getXmlFragment('default')
  let seed = 7
  const random = (below: number) => (seed = (seed * 16807) % 2147483647) % below
  const texts = Array.from({ length: paragraphs }, () => new Y.XmlText('lorem ipsum dolor sit amet '.repeat(6)))
  document.transact(() => {
    fragment.push(
      texts.map((text) => {
        const element = new Y.XmlElement('paragraph')
        element.insert(0, [text])
        return element
      }),
    )
  })
  document.transact(() => {
    for (let i = 0; i < edits; i++) {
      const text = texts[random(paragraphs)]!
      // Inserting at the very start never merges with the neighbour, so every edit stays a separate item.
      if (random(10) < 8) text.insert(0, 'x')
      else text.delete(0, 1)
    }
  })
  return Y.encodeStateAsUpdate(document)
}

/**
 * A small document that takes far longer to open than any test waits, on any machine: many people typed one
 * letter into the same text without seeing each other, and Yjs compares each letter with all that are before it.
 */
export function endlessDocument(people = 20_000): Uint8Array {
  const bytes: number[] = []
  const number = (value: number) => {
    for (; value > 127; value = Math.floor(value / 128)) bytes.push((value % 128) | 128)
    bytes.push(value)
  }
  const string = (value: string) => {
    number(value.length)
    for (const character of value) bytes.push(character.charCodeAt(0))
  }
  const TEXT = 4
  const HAS_RIGHT_NEIGHBOUR = 64
  number(people + 1)
  // Yjs starts with the highest client id, so later letters go further to the right and pass all earlier ones.
  for (let client = people; client > 0; client--) {
    for (const value of [1, client, 0, TEXT | HAS_RIGHT_NEIGHBOUR, 0, people - client]) number(value)
    string('y')
  }
  for (const value of [1, 0, 0, TEXT, 1]) number(value)
  string('text')
  string('x'.repeat(people))
  number(0)
  return Uint8Array.from(bytes)
}
