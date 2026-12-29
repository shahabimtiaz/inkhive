import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'
import { type WebSocket, WebSocketServer } from 'ws'
import type { Config } from '../config.ts'
import { transferable } from '../content/state.ts'
import { isDocumentId } from '../document-id.ts'
import { CLOSE } from './protocol.ts'
import type { ShardPool } from './shard-pool.ts'

const HEARTBEAT_MS = 25_000
const MAX_BUFFERED_BYTES = 64 * 1024 * 1024
const PATH = /^\/collab\/([^/?]+)\/?(?:\?|$)/

interface Client {
  socket: WebSocket
  shard: number
  alive: boolean
}

/** Accepts WebSockets and passes their frames, unread, to the shard that hosts the document. */
export class Gateway {
  readonly #pool: ShardPool
  readonly #config: Config
  readonly #server: WebSocketServer
  readonly #clients = new Map<number, Client>()
  readonly #heartbeat: NodeJS.Timeout
  #nextId = 1

  constructor(http: Server, pool: ShardPool, config: Config) {
    this.#pool = pool
    this.#config = config
    this.#server = new WebSocketServer({ noServer: true, maxPayload: config.maxMessageBytes, perMessageDeflate: false })
    http.on('upgrade', (request, socket, head) => this.#onUpgrade(request, socket, head))

    pool.on('send', (id, data) => {
      const client = this.#clients.get(id)
      if (!client) return
      // A client that stopped reading would otherwise use up the memory of the server.
      if (client.socket.bufferedAmount > MAX_BUFFERED_BYTES) client.socket.terminate()
      else client.socket.send(data)
    })
    pool.on('close', (id, code, reason) => this.#clients.get(id)?.socket.close(code, reason))
    pool.on('shardLost', (shard) => {
      // Clients reconnect on their own and send again whatever the shard had not saved.
      for (const [id, client] of this.#clients) {
        if (client.shard !== shard) continue
        this.#clients.delete(id)
        client.socket.close(CLOSE.restart, 'Restarting')
      }
    })

    this.#heartbeat = setInterval(() => {
      for (const client of this.#clients.values()) {
        if (!client.alive) {
          client.socket.terminate()
          continue
        }
        client.alive = false
        client.socket.ping()
      }
    }, HEARTBEAT_MS)
  }

  get connections(): number {
    return this.#clients.size
  }

  close(): void {
    clearInterval(this.#heartbeat)
    for (const client of this.#clients.values()) client.socket.close(CLOSE.restart, 'Restarting')
    this.#server.close()
  }

  /** Drops clients that did not answer the closing handshake, for example because their laptop is asleep. */
  terminate(): void {
    for (const socket of this.#server.clients) socket.terminate()
  }

  #onUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const reject = (status: string): void => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    }
    socket.on('error', () => socket.destroy())

    const documentId = this.#documentId(request.url)
    if (!documentId) return reject('404 Not Found')
    if (!this.#originAllowed(request)) return reject('403 Forbidden')
    const shard = this.#pool.shardOf(documentId)
    if (!this.#pool.isRunning(shard)) return reject('503 Service Unavailable')
    this.#server.handleUpgrade(request, socket, head, (webSocket) => this.#onConnection(webSocket, documentId, shard))
  }

  #documentId(url = ''): string | null {
    const encoded = PATH.exec(url)?.[1]
    if (!encoded) return null
    try {
      const id = decodeURIComponent(encoded)
      return isDocumentId(id) ? id : null
    } catch {
      return null
    }
  }

  #originAllowed(request: IncomingMessage): boolean {
    const { origin, host } = request.headers
    // Other backends send no Origin header. Browsers always do.
    if (!origin || this.#config.corsOrigins.length === 0 || this.#config.corsOrigins.includes('*')) return true
    if (this.#config.corsOrigins.includes(origin)) return true
    return URL.canParse(origin) && new URL(origin).host === host
  }

  #onConnection(socket: WebSocket, documentId: string, shard: number): void {
    const id = this.#nextId++
    const client: Client = { socket, shard, alive: true }
    this.#clients.set(id, client)
    this.#pool.post(shard, { type: 'open', socket: id, documentId })

    socket.on('message', (raw, isBinary) => {
      if (!isBinary || !this.#clients.has(id)) return
      const data = transferable(raw as Buffer)
      this.#pool.post(shard, { type: 'data', socket: id, data }, [data.buffer])
    })
    socket.on('pong', () => {
      client.alive = true
      this.#pool.post(shard, { type: 'alive', socket: id })
    })
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      if (this.#clients.delete(id)) this.#pool.post(shard, { type: 'closed', socket: id })
    })
  }
}
