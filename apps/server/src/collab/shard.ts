import { monitorEventLoopDelay } from 'node:perf_hooks'
import { workerData } from 'node:worker_threads'
import { type Connection, type Document, Hocuspocus, type onStoreDocumentPayload, type WebSocketLike } from '@hocuspocus/server'
import * as Y from 'yjs'
import { accessTo, Authenticator } from '../auth.ts'
import type { Config } from '../config.ts'
import { appendContent, replaceContent } from '../content/prosemirror.ts'
import { decodeContent, parseContentRequest } from '../content/requests.ts'
import { applyUpdates, transferable } from '../content/state.ts'
import { notFound, unavailable } from '../errors.ts'
import { log, silenceLogs } from '../log.ts'
import { openStorage } from '../storage/storage.ts'
import { emit, serve } from '../worker-runtime.ts'
import { hasRoomFor } from './memory.ts'
import { CLOSE, type Edit, type ShardEvent, type ShardInput } from './protocol.ts'

/**
 * Runs in a worker thread and hosts the live copy of every document assigned to it. Decoding a big
 * document blocks a thread for a while and there is no way around that in Yjs, so it happens here,
 * where it cannot stop the API, the health check or the documents of other shards.
 */

const config = workerData as Config
silenceLogs(config.quiet)
const storage = openStorage(config, 3)
const auth = new Authenticator(config)
const send = (event: ShardEvent, transfer?: ArrayBuffer[]) => emit(event, transfer)

const STORE_RETRY_MS = 5000
const TOKEN_CHECK_MS = 5000
const STATS_INTERVAL_MS = 5000
const FULL_REPORT_INTERVAL_MS = 60_000

interface Context {
  documentId: string
  user: { id: string; name: string }
  expiresAt: number | null
  /** Missing for edits through the API. */
  socket?: RemoteSocket
}

/** Makes a client socket owned by the gateway look like a local WebSocket to Hocuspocus. */
class RemoteSocket implements WebSocketLike {
  readyState = 1
  readonly id: number
  readonly documentId: string

  constructor(id: number, documentId: string) {
    this.id = id
    this.documentId = documentId
  }

  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    if (this.readyState !== 1) return
    const copy = transferable(data as Uint8Array)
    send({ type: 'send', socket: this.id, data: copy }, [copy.buffer])
  }

  close(code: number = CLOSE.goingAway, reason = ''): void {
    if (this.readyState !== 1) return
    this.readyState = 3
    send({ type: 'close', socket: this.id, code, reason })
  }
}

const sockets = new Map<number, { socket: RemoteSocket; client: ReturnType<Hocuspocus['handleConnection']> }>()

function closeSocket({ id }: RemoteSocket, code: number, reason: string): void {
  const entry = sockets.get(id)
  if (!entry) return
  entry.socket.close(code, reason)
  entry.client.handleClose({ code, reason })
  sockets.delete(id)
}

function closeSockets(documentId: string, code: number, reason: string): void {
  for (const { socket } of sockets.values()) if (socket.documentId === documentId) closeSocket(socket, code, reason)
}

/** The client learns `reason` through `onAuthenticationFailed`. An empty message keeps it out of the error log. */
const refuse = (reason: string) => Object.assign(new Error(''), { reason })

interface Changes {
  /** Not in the database yet, and not part of a save that is under way. */
  waiting: Uint8Array[]
  /** How many changes there were so far, and how many of them are in the database. */
  received: number
  saved: number
  retry?: NodeJS.Timeout
}

const changes = new WeakMap<Document, Changes>()
function changesOf(document: Document): Changes {
  let entry = changes.get(document)
  if (!entry) changes.set(document, (entry = { waiting: [], received: 0, saved: 0 }))
  return entry
}
const deleted = new Set<string>()

const broadcast = (document: Document, message: object) => document.broadcastStateless(JSON.stringify(message))

const hocuspocus = new Hocuspocus<Context>({
  quiet: true,
  debounce: config.storeDebounceMs,
  maxDebounce: Math.max(config.storeDebounceMs * 4, 2000),
  authenticationTimeout: 10_000,
  maxPendingDocuments: 1,

  async onAuthenticate({ token, documentName, connectionConfig, context }) {
    // A socket is routed by the id in its URL. Another name would load a second live copy of a document.
    if (documentName !== context.documentId) throw refuse('forbidden')
    const identity = await auth.identify(token)
    if (!identity) throw refuse('unauthorized')
    const access = accessTo(identity, documentName)
    if (!access) throw refuse('forbidden')
    const document = await storage.getDocument(documentName).catch((error) => {
      // Says nothing about this person, so it must not look like a refusal.
      log.error('Could not read a document', { documentId: documentName, error })
      if (context.socket) closeSocket(context.socket, CLOSE.tryAgainLater, 'unavailable')
      throw refuse('unavailable')
    })
    if (!document) throw refuse('not-found')
    if (document.status === 'quarantined') throw refuse('quarantined')
    connectionConfig.readOnly = access === 'read' || document.sizeBytes > config.maxDocumentBytes
    return { ...context, user: { id: identity.id, name: identity.name }, expiresAt: identity.expiresAt }
  },

  async onLoadDocument({ document, documentName }) {
    let state
    try {
      state = await storage.loadState(documentName)
    } catch (error) {
      // Never continue with an empty document here: clients would see a blank page and could save it.
      log.error('Could not read a document', { documentId: documentName, error })
      closeSockets(documentName, CLOSE.tryAgainLater, 'unavailable')
      throw refuse('unavailable')
    }
    if (!state) {
      closeSockets(documentName, CLOSE.goingAway, 'Document deleted')
      throw refuse('not-found')
    }
    const bytes = state.updates.reduce((total, update) => total + update.byteLength, 0)
    const alone = hocuspocus.documents.size === 0
    // Running out of memory would throw out everybody on this shard, so the newcomer has to wait instead.
    if (!alone && !hasRoomFor(bytes, config.shardMemoryMb * 1024 * 1024)) {
      reportFull(documentName)
      closeSockets(documentName, CLOSE.tryAgainLater, 'unavailable')
      throw refuse('unavailable')
    }

    send({ type: 'decoding', documentId: documentName, alone })
    const startedAt = performance.now()
    applyUpdates(document, state.updates)
    send({
      type: 'decoded',
      documentId: documentName,
      durationMs: performance.now() - startedAt,
      bytes,
      crashCount: state.crashCount,
    })
  },

  /** Presence says who somebody is, so the name comes from the token and nobody touches the entry of another user. */
  async beforeHandleAwareness({ document, connection, states, removedClients }) {
    if (!connection) return
    const { user } = connection.context
    const taken = (clientId: number) =>
      document.getConnections().some((other) => other.context.user.id !== user.id && document.getClients(other).has(clientId))
    for (const clientId of removedClients) if (taken(clientId)) removedClients.delete(clientId)
    for (const [clientId, state] of states) {
      if (taken(clientId)) states.delete(clientId)
      else if (typeof state.user === 'object' && state.user !== null) state.user = { ...state.user, id: user.id, name: user.name }
    }
  },

  async onChange({ document, update }) {
    const entry = changesOf(document)
    entry.waiting.push(update)
    entry.received++
  },

  async onStoreDocument(payload) {
    const { document, documentName } = payload
    const entry = changesOf(document)
    const { waiting, received } = entry
    if (waiting.length === 0 || deleted.has(documentName)) return
    entry.waiting = []

    let result
    try {
      result = await storage.appendUpdate(documentName, waiting.length === 1 ? waiting[0]! : Y.mergeUpdates(waiting))
    } catch (error) {
      entry.waiting = waiting.concat(entry.waiting)
      broadcast(document, { type: 'save-delayed' })
      retryStore(payload)
      throw error
    }
    clearTimeout(entry.retry)
    entry.retry = undefined
    if (!result) {
      dropDocument(document)
      return
    }
    entry.saved = received
    if (entry.waiting.length === 0) broadcast(document, { type: 'saved', at: new Date().toISOString() })
    send({
      type: 'stored',
      documentId: documentName,
      pendingUpdates: result.pendingUpdates,
      pendingBytes: result.pendingBytes,
      user: (payload.lastContext as Partial<Context> | undefined)?.user?.name ?? null,
    })
  },

  /** Keeps a document in memory until its changes are saved, also when everybody has left. */
  async beforeUnloadDocument({ document }) {
    const { received, saved } = changesOf(document)
    if (saved < received && !deleted.has(document.name) && !hocuspocus.isShuttingDown) throw new Error('')
  },

  async afterUnloadDocument({ documentName }) {
    deleted.delete(documentName)
    send({ type: 'unloaded', documentId: documentName })
  },
})

/** Every failed save asks for a retry, but one per document is enough. */
function retryStore(payload: onStoreDocumentPayload): void {
  const entry = changesOf(payload.document)
  entry.retry ??= setTimeout(() => {
    entry.retry = undefined
    if (!payload.document.isDestroyed) void hocuspocus.storeDocumentHooks(payload.document, payload, true)
  }, STORE_RETRY_MS)
}

let fullReportedAt = -Infinity
function reportFull(documentId: string): void {
  // Clients keep trying, which would fill the log.
  if (performance.now() - fullReportedAt < FULL_REPORT_INTERVAL_MS) return
  fullReportedAt = performance.now()
  log.warn('A shard has no memory left for another document. Raise SHARD_MEMORY_MB or SHARDS', { documentId })
}

/** Disconnects everybody from a document that no longer exists, without saving it again. */
function dropDocument(document: Document): void {
  deleted.add(document.name)
  clearTimeout(changesOf(document).retry)
  broadcast(document, { type: 'deleted' })
  closeSockets(document.name, CLOSE.goingAway, 'Document deleted')
  // Nobody may be connected, for example when it was only kept for its unsaved changes.
  void hocuspocus.unloadDocument(document)
}

/** Returns once everything received so far is in the database. */
async function flush(documentId: string): Promise<void> {
  const document = hocuspocus.documents.get(documentId)
  if (!document) return
  const entry = changesOf(document)
  const { received } = entry
  if (entry.saved >= received) return
  // Waits for a save that is under way, then saves the rest.
  await hocuspocus.storeDocumentHooks(
    document,
    {
      instance: hocuspocus,
      clientsCount: document.getConnectionsCount(),
      document,
      documentName: documentId,
      lastContext: {} as Context,
      lastTransactionOrigin: { source: 'local' },
    },
    true,
  )
  if (deleted.has(documentId)) throw notFound()
  if (entry.saved < received) throw unavailable('The latest changes could not be saved yet. The server keeps them and tries again')
}

/** Parses the change first, so that a bad one is refused before the document is loaded. */
function prepare(change: Edit): (document: Y.Doc) => void {
  if (change.kind === 'merge') return (document) => Y.applyUpdate(document, change.update)
  const { nodes, mode } =
    change.kind === 'restore' ? { nodes: decodeContent(change.content), mode: 'replace' } : parseContentRequest(change.body)
  return (document) => (mode === 'append' ? appendContent(document, nodes) : replaceContent(document, nodes))
}

async function edit(documentId: string, change: Edit, user: { id: string; name: string }, notice?: object): Promise<void> {
  const apply = prepare(change)
  const connection = await hocuspocus.openDirectConnection(documentId, { documentId, user, expiresAt: null }).catch(() => {
    throw unavailable('The document could not be loaded')
  })
  const document = connection.document!
  try {
    await connection.transact(apply)
    if (notice) broadcast(document, notice)
    await flush(documentId)
  } finally {
    await connection.disconnect()
  }
}

function remove(documentId: string): void {
  const document = hocuspocus.documents.get(documentId)
  if (document) dropDocument(document)
  else closeSockets(documentId, CLOSE.goingAway, 'Document deleted')
}

async function shutdown(): Promise<void> {
  // Hocuspocus only saves what is scheduled, and an earlier save may have failed.
  await Promise.allSettled([...hocuspocus.documents.keys()].map(flush))
  await hocuspocus.destroy()
  await storage.close()
}

function onInput(message: ShardInput): void {
  if (message.type === 'open') {
    const socket = new RemoteSocket(message.socket, message.documentId)
    const client = hocuspocus.handleConnection(socket, new Request('http://shard'), {
      documentId: message.documentId,
      user: { id: '', name: '' },
      expiresAt: null,
      socket,
    })
    sockets.set(message.socket, { socket, client })
    return
  }
  const entry = sockets.get(message.socket)
  if (!entry) return
  if (message.type === 'data') {
    entry.client.handleMessage(message.data)
  } else if (message.type === 'alive') {
    entry.client.touch()
  } else {
    entry.socket.readyState = 3
    entry.client.handleClose()
    sockets.delete(message.socket)
  }
}

setInterval(() => {
  const now = Date.now() / 1000
  for (const document of hocuspocus.documents.values()) {
    document.getConnections().forEach((connection: Connection<Context>) => {
      const { expiresAt } = connection.context
      if (expiresAt !== null && expiresAt <= now) connection.webSocket.close(4401, 'Token expired')
    })
  }
}, TOKEN_CHECK_MS)

const eventLoop = monitorEventLoopDelay({ resolution: 20 })
eventLoop.enable()
setInterval(() => {
  send({
    type: 'stats',
    stats: {
      documents: hocuspocus.documents.size,
      connections: sockets.size,
      eventLoopDelayMs: Math.round(eventLoop.max / 1e6),
    },
  })
  eventLoop.reset()
}, STATS_INTERVAL_MS)

serve<ShardInput>({ flush, edit, remove, shutdown }, onInput)
