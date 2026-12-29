import * as Y from 'yjs'
import { applyUpdates } from '../content/state.ts'
import { notFound } from '../errors.ts'
import type { Storage } from '../storage/storage.ts'
import { emit } from '../worker-runtime.ts'
import type { DecodingEvent } from './decoding-host.ts'

/** Runs in worker threads that read documents without editing them. */

const send = (event: DecodingEvent) => emit(event)

/** With a `suspect`, that document gets the blame if decoding kills this thread. */
export function withDocument<T>(updates: Uint8Array[], work: (document: Y.Doc) => T, suspect?: string): T {
  const document = new Y.Doc()
  try {
    if (suspect) send({ type: 'decoding', documentId: suspect })
    applyUpdates(document, updates)
    if (suspect) send({ type: 'decoded' })
    return work(document)
  } finally {
    document.destroy()
  }
}

export const storedDocuments =
  (storage: Storage) =>
  async <T>(documentId: string, work: (document: Y.Doc) => T): Promise<T> => {
    const state = await storage.loadState(documentId)
    if (!state) throw notFound()
    return withDocument(state.updates, work, documentId)
  }
