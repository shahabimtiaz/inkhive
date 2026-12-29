import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { ApiError } from '../api/client'
import type { Access, Doc } from '../api/types'
import { createStore, type Store } from '../lib/store'
import { FRAGMENT, hasVisibleContent, type UnsupportedTypes } from './document-content'
import type { SaveState } from './save-status'

/**
 * Opens one document. The order is what keeps a document from ever showing up blank:
 *
 *   local copy -> complete state from the server -> live connection
 *
 * `view` only becomes `ready` once there is content to show, or once the server has proved that
 * the document is empty. The editor is mounted on `ready` and never before.
 */

export type DeniedReason = 'unauthorized' | 'forbidden' | 'not-found' | 'quarantined' | 'deleted'

export type View =
  | { name: 'loading'; step: 'device' | 'server' }
  | { name: 'ready' }
  | { name: 'error'; message: string }
  | { name: 'denied'; reason: DeniedReason }
  | { name: 'unsupported'; types: UnsupportedTypes }

export interface SessionSnapshot extends SaveState {
  view: View
  doc: Doc | null
  access: Access
}

/** The copy of the document kept on this device. */
export interface LocalCopy {
  /** Resolves once stored updates are in the Y.Doc; rejects when storage is unavailable. */
  ready: Promise<void>
  readDoc: () => Promise<Doc | null>
  writeDoc: (doc: Doc) => void
  close: () => void
  erase: () => Promise<void>
}

export interface ConnectionEvents {
  onStatus: (status: 'connecting' | 'connected' | 'disconnected') => void
  onSynced: () => void
  onUnsyncedChanges: (count: number) => void
  onScope: (access: Access) => void
  onDenied: (reason: string) => void
  onMessage: (payload: string) => void
}

/** Remembers, across reloads, which documents have edits the server has not confirmed. */
export interface UnsyncedJournal {
  has: (id: string) => boolean
  add: (id: string) => void
  remove: (id: string) => void
}

export interface SessionDeps {
  loadDoc: (id: string, signal: AbortSignal) => Promise<Doc>
  loadState: (id: string, signal: AbortSignal) => Promise<Uint8Array[]>
  openLocalCopy: (id: string, ydoc: Y.Doc) => LocalCopy
  connect: (id: string, awareness: Awareness, events: ConnectionEvents) => { destroy: () => void }
  findUnsupported: (fragment: Y.XmlFragment) => UnsupportedTypes | null
  journal: UnsyncedJournal
  onRestored?: () => void
  /** Called right before the server's state is applied, possibly while somebody is writing. */
  beforeServerState?: () => void
  retryDelay?: (attempt: number) => number
  localTimeout?: number
}

export interface DocumentSession {
  id: string
  ydoc: Y.Doc
  /** Exists before the connection does, so the editor never has to be rebuilt for it. */
  awareness: Awareness
  state: Pick<Store<SessionSnapshot>, 'get' | 'subscribe'>
  /** Try the server again now instead of waiting for the next automatic attempt. */
  retryNow: () => void
  updateDoc: (doc: Doc) => void
  /** Re-checks the document after the mounted editor met content it cannot represent. */
  recheckContent: () => void
  destroy: () => void
}

/** Marks the transaction that applies the server's state. */
const SERVER_STATE = Symbol('server state')

const DENIED: Record<string, DeniedReason> = {
  unauthorized: 'unauthorized',
  forbidden: 'forbidden',
  'not-found': 'not-found',
  not_found: 'not-found',
  quarantined: 'quarantined',
}

// Goes by the code, not the status: a 404 from a proxy says nothing about the document.
const deniedReason = (error: unknown): DeniedReason | undefined =>
  error instanceof ApiError ? DENIED[error.code] : undefined

const failureMessage = (error: unknown): string => {
  if (error instanceof ApiError) return error.message
  if (error instanceof TypeError) return 'The server can’t be reached.'
  return error instanceof Error ? error.message : 'Something went wrong.'
}

const defaultRetryDelay = (attempt: number) => Math.min(30_000, 2_000 * 2 ** attempt)

const withTimeout = (promise: Promise<void>, ms: number) => {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Local storage did not answer.')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

export const openDocument = (id: string, deps: SessionDeps): DocumentSession => {
  const ydoc = new Y.Doc()
  const awareness = new Awareness(ydoc)
  const fragment = ydoc.getXmlFragment(FRAGMENT)
  const aborter = new AbortController()
  const retryDelay = deps.retryDelay ?? defaultRetryDelay
  const store = createStore<SessionSnapshot>({
    view: { name: 'loading', step: 'device' },
    doc: null,
    access: 'read',
    connection: 'connecting',
    unsynced: deps.journal.has(id),
    unstored: false,
    delayed: false,
  })

  let destroyed = false
  let connection: { destroy: () => void } | null = null
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0
  let fetching = false

  const update = (patch: Partial<SessionSnapshot>) => {
    if (!destroyed) store.set(current => ({ ...current, ...patch }))
  }

  const local = deps.openLocalCopy(id, ydoc)

  const disconnect = () => {
    clearTimeout(retryTimer)
    connection?.destroy()
    connection = null
  }

  const deny = (reason: DeniedReason) => {
    disconnect()
    aborter.abort()
    // The server also says "not found" for a document this person may no longer see, so edits it
    // never received survive that answer. Every other reason keeps the copy in any case.
    const obsolete = reason === 'deleted' || (reason === 'not-found' && !deps.journal.has(id))
    update({ view: { name: 'denied', reason }, ...(obsolete && { unsynced: false }) })
    if (obsolete) {
      deps.journal.remove(id)
      void local.erase().catch(() => undefined)
    }
  }

  /** Lets the editor mount, unless it would damage the document. */
  const show = () => {
    const types = deps.findUnsupported(fragment)
    if (types) disconnect()
    update({ view: types ? { name: 'unsupported', types } : { name: 'ready' } })
    return !types
  }

  const onLocalEdit = (_update: Uint8Array, _origin: unknown, _doc: Y.Doc, tr: Y.Transaction) => {
    if (!tr.local || store.get().access === 'read') return
    if (!deps.journal.has(id)) deps.journal.add(id)
    const { unsynced, unstored } = store.get()
    if (!unsynced || !unstored) update({ unsynced: true, unstored: true })
  }
  ydoc.on('update', onLocalEdit)

  const onMessage = (payload: string) => {
    let message: { type?: unknown } | null = null
    try {
      message = JSON.parse(payload)
    } catch {
      return
    }
    if (message?.type === 'deleted') deny('deleted')
    else if (message?.type === 'restored') deps.onRestored?.()
    else if (message?.type === 'save-delayed') update({ delayed: true })
    else if (message?.type === 'saved') {
      const { unsynced, unstored } = store.get()
      update({ delayed: false, unstored: unsynced && unstored })
    }
  }

  const connect = () => {
    if (connection) return
    connection = deps.connect(id, awareness, {
      onStatus: status => {
        if (destroyed || status !== 'disconnected') return
        // The server stores what it has when a connection ends, so only unconfirmed edits remain.
        update({ connection: 'offline', unstored: store.get().unsynced, delayed: false })
      },
      onSynced: () => {
        attempt = 0
        update({ connection: 'connected' })
      },
      onUnsyncedChanges: count => {
        if (destroyed || count > 0) return
        deps.journal.remove(id)
        update({ unsynced: false })
      },
      onScope: access => update({ access }),
      onDenied: reason => {
        // Not a verdict on this person: the server closes the socket and the provider tries again.
        if (destroyed || reason === 'unavailable') return
        const known = DENIED[reason]
        if (known) return deny(known)
        // Nor is a reason this editor has never heard of, but then nobody else starts over.
        disconnect()
        update({ connection: 'offline', unstored: store.get().unsynced, delayed: false })
        retryLater()
      },
      onMessage: payload => {
        if (!destroyed) onMessage(payload)
      },
    })
  }

  const applyState = (doc: Doc, updates: Uint8Array[]) => {
    deps.beforeServerState?.()
    Y.transact(
      ydoc,
      () => {
        for (const bytes of updates) Y.applyUpdate(ydoc, bytes, SERVER_STATE)
      },
      SERVER_STATE,
      false,
    )
    if (hasVisibleContent(fragment)) return
    // Looks empty. Believe it only if nothing hints at content that did not arrive.
    if (ydoc.store.pendingStructs || (updates.length === 0 && doc.sizeBytes > 0)) {
      throw new Error('The server sent an incomplete copy of this document.')
    }
  }

  const retryLater = () => {
    clearTimeout(retryTimer)
    retryTimer = setTimeout(() => void fetchState(), retryDelay(attempt))
    attempt += 1
  }

  const fetchState = async () => {
    if (fetching) return
    fetching = true
    try {
      const [doc, updates] = await Promise.all([
        deps.loadDoc(id, aborter.signal),
        deps.loadState(id, aborter.signal),
      ])
      if (destroyed) return
      applyState(doc, updates)
      local.writeDoc(doc)
      update({ doc, access: doc.access })
      if (show()) connect()
    } catch (error) {
      if (destroyed || aborter.signal.aborted) return
      const reason = deniedReason(error)
      if (reason) {
        deny(reason)
      } else if (store.get().view.name === 'ready') {
        update({ connection: 'offline' })
        retryLater()
      } else if (store.get().view.name !== 'unsupported') {
        update({ view: { name: 'error', message: failureMessage(error) } })
      }
    } finally {
      fetching = false
    }
  }

  const start = async () => {
    const hasLocalCopy = await withTimeout(local.ready, deps.localTimeout ?? 4_000).then(
      () => hasVisibleContent(fragment),
      () => false,
    )
    if (destroyed) return
    if (hasLocalCopy) {
      const doc = await local.readDoc().catch(() => null)
      if (destroyed) return
      // Without a remembered permission, stay read-only until the server says otherwise.
      update({ doc, access: doc?.access ?? 'read' })
      show()
    } else {
      update({ view: { name: 'loading', step: 'server' } })
    }
    await fetchState()
  }
  void start()

  return {
    id,
    ydoc,
    awareness,
    state: store,
    retryNow: () => {
      if (destroyed || connection || aborter.signal.aborted) return
      const { view } = store.get()
      if (view.name === 'loading' || view.name === 'unsupported') return
      clearTimeout(retryTimer)
      if (view.name === 'error') update({ view: { name: 'loading', step: 'server' } })
      void fetchState()
    },
    updateDoc: doc => {
      if (destroyed) return
      local.writeDoc(doc)
      update({ doc })
    },
    recheckContent: () => {
      const types = deps.findUnsupported(fragment)
      if (!types || destroyed) return
      disconnect()
      update({ view: { name: 'unsupported', types } })
    },
    destroy: () => {
      if (destroyed) return
      destroyed = true
      aborter.abort()
      disconnect()
      ydoc.off('update', onLocalEdit)
      local.close()
      awareness.destroy()
      ydoc.destroy()
    },
  }
}
