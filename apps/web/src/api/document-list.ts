import { createStore } from '../lib/store'
import { type Api, errorMessage } from './client'
import type { Doc } from './types'

export interface DocumentListState {
  query: string
  documents: Doc[]
  nextCursor: string | null
  status: 'loading' | 'ready' | 'error'
  error: string | null
}

const INITIAL: DocumentListState = {
  query: '',
  documents: [],
  nextCursor: null,
  status: 'loading',
  error: null,
}

/** The document list in the sidebar. Only the answer to the latest request counts. */
export const createDocumentList = (api: Pick<Api, 'listDocuments'>) => {
  const store = createStore(INITIAL)
  let aborter = new AbortController()

  const load = async (cursor: string | null) => {
    aborter.abort()
    aborter = new AbortController()
    const { signal } = aborter
    store.set(current => ({ ...current, status: 'loading', error: null }))
    try {
      const page = await api.listDocuments(store.get().query, cursor, signal)
      if (signal.aborted) return
      store.set(current => {
        const known = cursor ? current.documents : []
        const ids = new Set(known.map(doc => doc.id))
        return {
          ...current,
          documents: [...known, ...page.documents.filter(doc => !ids.has(doc.id))],
          nextCursor: page.nextCursor,
          status: 'ready',
        }
      })
    } catch (error) {
      if (signal.aborted) return
      store.set(current => ({ ...current, status: 'error', error: errorMessage(error) }))
    }
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    refresh: () => load(null),
    loadMore: () => {
      const { nextCursor, status } = store.get()
      return nextCursor && status !== 'loading' ? load(nextCursor) : Promise.resolve()
    },
    search: (query: string) => {
      if (query === store.get().query) return
      store.set(current => ({ ...current, query }))
      void load(null)
    },
    /** Shows a new or renamed document right away, without asking the server for the list again. */
    put: (doc: Doc) =>
      store.set(current => {
        const isKnown = current.documents.some(other => other.id === doc.id)
        return {
          ...current,
          documents: isKnown
            ? current.documents.map(other => (other.id === doc.id ? doc : other))
            : [doc, ...current.documents],
        }
      }),
    remove: (id: string) =>
      store.set(current => ({
        ...current,
        documents: current.documents.filter(doc => doc.id !== id),
      })),
    reset: () => {
      aborter.abort()
      store.set(INITIAL)
    },
  }
}
