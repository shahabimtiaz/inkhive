import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { ApiError } from '../src/api/client'
import type { Doc } from '../src/api/types'
import { FRAGMENT } from '../src/collab/document-content'
import {
  openDocument,
  type ConnectionEvents,
  type DocumentSession,
  type SessionDeps,
} from '../src/collab/open-document'

const doc = (patch: Partial<Doc> = {}): Doc => ({
  id: 'a',
  title: 'Plan',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  sizeBytes: 0,
  status: 'ok',
  access: 'write',
  ...patch,
})

const write = (ydoc: Y.Doc, text: string) => {
  const paragraph = new Y.XmlElement('paragraph')
  paragraph.insert(0, [new Y.XmlText(text)])
  ydoc.getXmlFragment(FRAGMENT).insert(0, [paragraph])
}

const updateWith = (text: string) => {
  const source = new Y.Doc()
  write(source, text)
  return Y.encodeStateAsUpdate(source)
}

const offline = () => Promise.reject(new TypeError('Failed to fetch'))

interface Setup extends Partial<SessionDeps> {
  /** Text in the copy on this device. */
  cached?: string
  cachedDoc?: Doc | null
  localReady?: Promise<void>
}

const setup = ({ cached, cachedDoc = doc(), localReady, ...overrides }: Setup = {}) => {
  const log: string[] = []
  const unsynced = new Set<string>()
  const connections: { events: ConnectionEvents; destroy: ReturnType<typeof vi.fn> }[] = []
  const erase = vi.fn(async () => undefined)
  const deps: SessionDeps = {
    loadDoc: async () => doc({ sizeBytes: 10 }),
    loadState: async () => {
      log.push('state')
      return [updateWith('from the server')]
    },
    openLocalCopy: (_id, ydoc) => ({
      ready: (localReady ?? Promise.resolve()).then(() => {
        log.push('local')
        if (cached !== undefined) {
          Y.applyUpdate(ydoc, cached === '' ? updateWith('') : updateWith(cached))
        }
      }),
      readDoc: async () => cachedDoc,
      writeDoc: vi.fn(),
      close: vi.fn(),
      erase,
    }),
    connect: (_id, _awareness, events) => {
      log.push('connect')
      const connection = { events, destroy: vi.fn() }
      connections.push(connection)
      return connection
    },
    findUnsupported: () => null,
    journal: {
      has: id => unsynced.has(id),
      add: id => void unsynced.add(id),
      remove: id => void unsynced.delete(id),
    },
    ...overrides,
  }
  return { deps, log, unsynced, connections, erase }
}

let session: DocumentSession
const open = (deps: SessionDeps) => (session = openDocument('a', deps))
const view = () => session.state.get().view
const text = () => session.ydoc.getXmlFragment(FRAGMENT).toString()
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  session.destroy()
  vi.useRealTimers()
})

describe('openDocument', () => {
  it('loads the local copy, then the state, then connects, then shows the editor', async () => {
    const { deps, log } = setup()
    const views: string[] = []
    open(deps)
    session.state.subscribe(() => views.push(`${view().name}:${text().length > 0}`))
    await settle()
    expect(log).toEqual(['local', 'state', 'connect'])
    expect(view()).toEqual({ name: 'ready' })
    expect(views.filter(entry => entry.startsWith('ready'))).not.toContain('ready:false')
  })

  it('shows a cached document without waiting for the server', async () => {
    const { deps, connections } = setup({
      cached: 'from this device',
      loadState: () => new Promise(() => undefined),
    })
    open(deps)
    await settle()
    expect(view()).toEqual({ name: 'ready' })
    expect(session.state.get().access).toBe('write')
    expect(connections).toHaveLength(0)
  })

  it('merges the server state into the cached copy before connecting', async () => {
    const { deps, connections } = setup({ cached: 'from this device' })
    open(deps)
    await settle()
    expect(text()).toContain('from this device')
    expect(text()).toContain('from the server')
    expect(connections).toHaveLength(1)
  })

  it('fails with an error, not a blank page, when the state is unreachable and nothing is cached', async () => {
    const { deps, connections } = setup({ loadState: offline })
    open(deps)
    await settle()
    expect(view().name).toBe('error')
    expect(connections).toHaveLength(0)
  })

  it('does not count a cached blank paragraph as content', async () => {
    const { deps } = setup({ cached: '', loadState: offline })
    open(deps)
    await settle()
    expect(view().name).toBe('error')
  })

  it('opens the cached copy offline and keeps trying until the server answers', async () => {
    let reachable = false
    const { deps, connections } = setup({
      cached: 'from this device',
      loadState: () => (reachable ? Promise.resolve([updateWith('from the server')]) : offline()),
      retryDelay: () => 1_000,
    })
    open(deps)
    await settle()
    expect(view().name).toBe('ready')
    expect(session.state.get().connection).toBe('offline')
    await vi.advanceTimersByTimeAsync(2_500)
    expect(connections).toHaveLength(0)
    reachable = true
    await vi.advanceTimersByTimeAsync(1_000)
    expect(connections).toHaveLength(1)
    expect(text()).toContain('from the server')
  })

  it('stays read-only offline when the permission is not known', async () => {
    const { deps } = setup({ cached: 'text', cachedDoc: null, loadState: offline })
    open(deps)
    await settle()
    expect(session.state.get().access).toBe('read')
  })

  it('allows an empty editor once the server proved the document is empty', async () => {
    const { deps } = setup({ loadDoc: async () => doc(), loadState: async () => [] })
    open(deps)
    await settle()
    expect(view()).toEqual({ name: 'ready' })
  })

  it('distrusts an empty state for a document that has a size', async () => {
    const { deps, connections } = setup({ loadState: async () => [] })
    open(deps)
    await settle()
    expect(view().name).toBe('error')
    expect(connections).toHaveLength(0)
  })

  it('distrusts a state that depends on updates that did not arrive', async () => {
    const source = new Y.Doc()
    write(source, 'first')
    const before = Y.encodeStateVector(source)
    write(source, 'second')
    const onlyLater = Y.encodeStateAsUpdate(source, before)
    const { deps } = setup({ loadState: async () => [onlyLater] })
    open(deps)
    await settle()
    expect(view().name).toBe('error')
  })

  it('reports a corrupt state as an error', async () => {
    const { deps } = setup({ loadState: async () => [new Uint8Array([200, 200, 200])] })
    open(deps)
    await settle()
    expect(view().name).toBe('error')
  })

  it('retries from the error screen', async () => {
    let calls = 0
    const { deps } = setup({
      loadState: () => (calls++ === 0 ? offline() : Promise.resolve([updateWith('back')])),
    })
    open(deps)
    await settle()
    session.retryNow()
    expect(view()).toEqual({ name: 'loading', step: 'server' })
    await settle()
    expect(view()).toEqual({ name: 'ready' })
  })

  it('still opens from the server when local storage never answers', async () => {
    const { deps } = setup({ localReady: new Promise(() => undefined), localTimeout: 500 })
    open(deps)
    await vi.advanceTimersByTimeAsync(499)
    expect(view()).toEqual({ name: 'loading', step: 'device' })
    await vi.advanceTimersByTimeAsync(1)
    expect(view()).toEqual({ name: 'ready' })
  })

  it('ignores answers that arrive after the document was closed', async () => {
    let answer: (updates: Uint8Array[]) => void = () => undefined
    const { deps, connections } = setup({
      loadState: () => new Promise(resolve => (answer = resolve)),
    })
    open(deps)
    await settle()
    const listener = vi.fn()
    session.state.subscribe(listener)
    session.destroy()
    answer([updateWith('late')])
    await settle()
    expect(listener).not.toHaveBeenCalled()
    expect(connections).toHaveLength(0)
    expect(text()).toBe('')
  })

  it('never mounts or connects a document with unsupported content', async () => {
    const types = { nodes: ['drawing'], marks: [] }
    const { deps, connections } = setup({ findUnsupported: () => types })
    open(deps)
    await settle()
    expect(view()).toEqual({ name: 'unsupported', types })
    expect(connections).toHaveLength(0)
  })

  it('unmounts when a peer adds unsupported content later', async () => {
    let types: { nodes: string[]; marks: string[] } | null = null
    const { deps, connections } = setup({ findUnsupported: () => types })
    open(deps)
    await settle()
    session.recheckContent()
    expect(view().name).toBe('ready')
    types = { nodes: ['drawing'], marks: [] }
    session.recheckContent()
    expect(view().name).toBe('unsupported')
    expect(connections[0]!.destroy).toHaveBeenCalled()
  })
})

describe('access problems', () => {
  it.each([
    [new ApiError(401, 'unauthorized', ''), 'unauthorized', false],
    [new ApiError(403, 'forbidden', ''), 'forbidden', false],
    [new ApiError(423, 'quarantined', ''), 'quarantined', false],
    [new ApiError(404, 'not_found', ''), 'not-found', true],
  ])('%#: a refused state fetch', async (error, reason, erased) => {
    const { deps, erase } = setup({
      cached: 'from this device',
      loadState: () => Promise.reject(error),
    })
    open(deps)
    await settle()
    expect(view()).toEqual({ name: 'denied', reason })
    expect(erase).toHaveBeenCalledTimes(erased ? 1 : 0)
  })

  it('keeps edits the server never received when the document cannot be found', async () => {
    const { deps, erase, unsynced } = setup({
      cached: 'edited offline',
      loadState: () => Promise.reject(new ApiError(404, 'not_found', '')),
    })
    unsynced.add('a')
    open(deps)
    await settle()
    expect(view()).toEqual({ name: 'denied', reason: 'not-found' })
    expect(erase).not.toHaveBeenCalled()
    expect(session.state.get().unsynced).toBe(true)
    expect(text()).toContain('edited offline')
  })

  it('does not take a proxy’s 404 page for a missing document', async () => {
    const { deps, erase } = setup({
      cached: 'from this device',
      loadState: () => Promise.reject(new ApiError(404, 'unexpected_response', '')),
    })
    open(deps)
    await settle()
    expect(view().name).toBe('ready')
    expect(erase).not.toHaveBeenCalled()
  })

  it('closes the connection when the server refuses it, and keeps unsynced edits', async () => {
    const { deps, connections, erase, unsynced } = setup()
    open(deps)
    await settle()
    write(session.ydoc, 'mine')
    connections[0]!.events.onDenied('forbidden')
    expect(view()).toEqual({ name: 'denied', reason: 'forbidden' })
    expect(connections[0]!.destroy).toHaveBeenCalledOnce()
    expect(erase).not.toHaveBeenCalled()
    expect(unsynced.has('a')).toBe(true)
  })

  it('keeps the document and the connection when the server is unavailable for a while', async () => {
    const { deps, connections } = setup()
    open(deps)
    await settle()
    connections[0]!.events.onDenied('unavailable')
    expect(view()).toEqual({ name: 'ready' })
    expect(session.state.get().connection).toBe('connecting')
    expect(connections[0]!.destroy).not.toHaveBeenCalled()
    connections[0]!.events.onStatus('disconnected')
    expect(session.state.get().connection).toBe('offline')
  })

  it('takes a refusal it does not understand for a temporary problem and connects again', async () => {
    const { deps, connections, erase } = setup({ retryDelay: () => 1_000 })
    open(deps)
    await settle()
    connections[0]!.events.onDenied('permission-denied')
    expect(view()).toEqual({ name: 'ready' })
    expect(session.state.get().connection).toBe('offline')
    expect(connections[0]!.destroy).toHaveBeenCalledOnce()
    expect(erase).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(connections).toHaveLength(2)
    connections[1]!.events.onSynced()
    expect(session.state.get().connection).toBe('connected')
  })

  it('waits longer each time a refusal repeats, until a connection works', async () => {
    const attempts: number[] = []
    const { deps, connections } = setup({ retryDelay: attempt => (attempts.push(attempt), 1_000) })
    open(deps)
    await settle()
    for (let i = 0; i < 3; i++) {
      connections.at(-1)!.events.onDenied('something-new')
      await vi.advanceTimersByTimeAsync(1_000)
    }
    connections.at(-1)!.events.onSynced()
    connections.at(-1)!.events.onDenied('something-new')
    expect(attempts).toEqual([0, 1, 2, 0])
  })

  it('erases the local copy when the document is deleted while open', async () => {
    const { deps, connections, erase } = setup()
    open(deps)
    await settle()
    connections[0]!.events.onMessage('{"type":"deleted"}')
    expect(view()).toEqual({ name: 'denied', reason: 'deleted' })
    expect(erase).toHaveBeenCalledOnce()
  })
})

describe('unsynced work', () => {
  it('tracks an edit until it is confirmed and stored', async () => {
    const { deps, connections, unsynced } = setup()
    open(deps)
    await settle()
    const { events } = connections[0]!
    events.onSynced()
    events.onUnsyncedChanges(0)
    expect(session.state.get()).toMatchObject({ connection: 'connected', unsynced: false })

    write(session.ydoc, 'mine')
    expect(session.state.get()).toMatchObject({ unsynced: true, unstored: true })
    events.onMessage('{"type":"saved"}')
    expect(session.state.get().unstored).toBe(true)
    events.onUnsyncedChanges(0)
    expect(unsynced.size).toBe(0)
    events.onMessage('{"type":"saved"}')
    expect(session.state.get()).toMatchObject({ unsynced: false, unstored: false })
  })

  it('reports a delayed save until the next successful one', async () => {
    const { deps, connections } = setup()
    open(deps)
    await settle()
    const { events } = connections[0]!
    events.onUnsyncedChanges(0)
    events.onMessage('{"type":"save-delayed"}')
    expect(session.state.get().delayed).toBe(true)
    events.onMessage('{"type":"saved"}')
    expect(session.state.get()).toMatchObject({ delayed: false, unstored: false })
  })

  it('does not take content from the server or this device for an edit', async () => {
    const { deps, unsynced } = setup({ cached: 'from this device' })
    open(deps)
    await settle()
    expect(unsynced.size).toBe(0)
  })

  it('remembers unsynced edits from an earlier visit', async () => {
    const { deps, connections, unsynced } = setup({ cached: 'edited offline' })
    unsynced.add('a')
    open(deps)
    await settle()
    expect(session.state.get().unsynced).toBe(true)
    connections[0]!.events.onUnsyncedChanges(0)
    expect(unsynced.has('a')).toBe(false)
  })

  it('ignores malformed messages', async () => {
    const { deps, connections } = setup()
    open(deps)
    await settle()
    for (const payload of ['', 'null', '[]', '{"type":1}']) {
      connections[0]!.events.onMessage(payload)
    }
    expect(view().name).toBe('ready')
  })
})
