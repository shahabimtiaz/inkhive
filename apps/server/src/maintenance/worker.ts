import { workerData } from 'node:worker_threads'
import * as Y from 'yjs'
import { findQuotes as quotesIn } from '../ask/words.ts'
import type { Config } from '../config.ts'
import { readContent, replaceContent, toPlainText } from '../content/prosemirror.ts'
import { encodeContent, parseCreateRequest } from '../content/requests.ts'
import { badRequest, notFound } from '../errors.ts'
import { openStorage, type VersionRecord } from '../storage/storage.ts'
import { serve } from '../worker-runtime.ts'
import { storedDocuments, withDocument } from './decoding.ts'
import type { NewDocument } from './maintenance.ts'
import { versionsToDelete } from './retention.ts'

/** Runs in a worker thread: everything that has to decode a document without editing it. */

const config = workerData as Config
const storage = openStorage(config, 2)
const withStoredDocument = storedDocuments(storage)

const examine = (documentId: string) => withStoredDocument(documentId, () => undefined)

/** Merges the update log into the snapshot, which also drops deleted content. */
async function compact(documentId: string): Promise<boolean> {
  const base = await storage.loadState(documentId)
  if (!base || base.updates.length === 0) return false
  const { state, text } = withDocument(base.updates, (document) => ({
    state: Y.encodeStateAsUpdate(document),
    text: toPlainText(readContent(document)),
  }))
  return storage.compact(documentId, base, state, text)
}

async function createVersion(
  documentId: string,
  options: { label: string | null; author: string | null; pinned: boolean },
): Promise<VersionRecord> {
  const state = await withStoredDocument(documentId, (document) => Y.encodeStateAsUpdate(document))
  const version = await storage.createVersion({ documentId, state, ...options })
  if (!options.pinned) {
    for (const id of versionsToDelete(await storage.listVersions(documentId), Date.now())) {
      await storage.deleteVersion(documentId, id)
    }
  }
  return version
}

function documentContent(documentId: string, format: 'json' | 'text'): Promise<Uint8Array> {
  return withStoredDocument(documentId, (document) => {
    const content = readContent(document)
    return encodeContent(format === 'text' ? toPlainText(content) : content)
  })
}

async function versionContent(documentId: string, versionId: string): Promise<Uint8Array> {
  const state = await storage.readVersion(documentId, versionId)
  if (!state) throw notFound('Version')
  return withDocument([state], (document) => encodeContent(readContent(document)))
}

/** The current content as one update, for making a copy. */
function documentState(documentId: string): Promise<{ state: Uint8Array; text: string }> {
  return withStoredDocument(documentId, (document) => ({
    state: Y.encodeStateAsUpdate(document),
    text: toPlainText(readContent(document)),
  }))
}

function buildDocument(body: Uint8Array): NewDocument {
  const { content, ...rest } = parseCreateRequest(body)
  if (!content) return rest
  return withDocument([], (document) => {
    replaceContent(document, content)
    return { ...rest, state: Y.encodeStateAsUpdate(document), text: toPlainText({ type: 'doc', content }) }
  })
}

/** Returns each quote as it is really written in the document now, or null when it is not there. */
function findQuotes(documentId: string, quotes: string[]): Promise<(string | null)[]> {
  return withStoredDocument(documentId, (document) => quotesIn(toPlainText(readContent(document)), quotes))
}

/** Decodes foreign Yjs data here first, so that broken data is refused before it touches a live document. */
function normalizeUpdate(update: Uint8Array, encoding: 'v1' | 'v2'): Uint8Array {
  const document = new Y.Doc()
  try {
    if (encoding === 'v2') Y.applyUpdateV2(document, update)
    else Y.applyUpdate(document, update)
    if (document.store.pendingStructs || document.store.pendingDs) throw new Error('incomplete')
    return Y.encodeStateAsUpdate(document)
  } catch {
    throw badRequest(`The body is not a complete Yjs ${encoding} document state`)
  } finally {
    document.destroy()
  }
}

serve({
  compact,
  examine,
  createVersion,
  documentContent,
  versionContent,
  documentState,
  buildDocument,
  normalizeUpdate,
  findQuotes,
  close: () => storage.close(),
})
