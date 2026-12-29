import { workerData } from 'node:worker_threads'
import * as Y from 'yjs'

/** Started by a test: decodes a document until the memory of this thread is used up. */
const documents: Y.Doc[] = []
for (;;) {
  const document = new Y.Doc()
  document.transact(() => Y.applyUpdate(document, workerData as Uint8Array))
  documents.push(document)
}
