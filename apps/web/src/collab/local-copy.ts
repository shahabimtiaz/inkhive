import { IndexeddbPersistence } from 'y-indexeddb'
import type * as Y from 'yjs'
import type { Doc } from '../api/types'
import type { LocalCopy, UnsyncedJournal } from './open-document'

const PREFIX = 'inkhive:'
const DOC_KEY = 'doc'
const JOURNAL_KEY = 'inkhive.unsynced'

const unavailable = (error: unknown): LocalCopy => ({
  ready: Promise.reject(error),
  readDoc: async () => null,
  writeDoc: () => undefined,
  close: () => undefined,
  erase: async () => undefined,
})

export const openLocalCopy = (id: string, ydoc: Y.Doc): LocalCopy => {
  let stored: IndexeddbPersistence
  try {
    stored = new IndexeddbPersistence(PREFIX + id, ydoc)
  } catch (error) {
    return unavailable(error)
  }
  return {
    ready: new Promise((resolve, reject) => {
      void stored.whenSynced.then(() => resolve())
      stored._db.catch(reject)
    }),
    readDoc: async () => ((await stored.get(DOC_KEY)) as Doc | undefined) ?? null,
    // Only a convenience for the next offline visit, so a failure to store it changes nothing.
    writeDoc: doc => void stored.set(DOC_KEY, doc as never).catch(() => undefined),
    close: () => void stored.destroy().catch(() => undefined),
    erase: () => stored.clearData(),
  }
}

const readJournal = (): string[] => {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(JOURNAL_KEY) ?? '[]')
    return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []
  } catch {
    return []
  }
}

const writeJournal = (ids: string[]) => {
  try {
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(ids))
  } catch {
    // Storage is full or blocked: only the warning before logging out is lost.
  }
}

export const unsyncedJournal: UnsyncedJournal & { count: () => number } = {
  has: id => readJournal().includes(id),
  add: id => writeJournal([...new Set([...readJournal(), id])]),
  remove: id => {
    const ids = readJournal()
    if (ids.includes(id)) writeJournal(ids.filter(other => other !== id))
  },
  count: () => readJournal().length,
}

export const eraseLocalCopies = async () => {
  localStorage.removeItem(JOURNAL_KEY)
  const databases = (await indexedDB.databases?.()) ?? []
  for (const { name } of databases) {
    // Waits by itself until open connections to the database are closed.
    if (name?.startsWith(PREFIX)) indexedDB.deleteDatabase(name)
  }
}
