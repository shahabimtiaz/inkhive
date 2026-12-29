import type { Doc, DocumentJson } from './api/types'
import { confirm } from './components/ui/confirm'
import { attempt, notify } from './components/ui/toasts'
import { passageTarget } from './editor/passage-target'
import { documentPath, navigate } from './lib/router'
import { api, documentList } from './services'

export const createDocument = async (input: { title?: string; content?: DocumentJson } = {}) => {
  const doc = await attempt('The document wasn’t created.', () => api.createDocument(input))
  if (!doc) return
  documentList.put(doc)
  navigate(documentPath(doc.id))
}

/** Opens the document of a source and shows the quote in it. */
export const openPassage = (documentId: string, quote: string) => {
  passageTarget.set({ documentId, quote })
  navigate(documentPath(documentId))
}

export const duplicateDocument = async (source: Doc) => {
  const doc = await attempt('The document wasn’t duplicated.', () =>
    api.duplicateDocument(source.id),
  )
  if (!doc) return
  documentList.put(doc)
  navigate(documentPath(doc.id))
}

export const renameDocument = async (id: string, title: string): Promise<Doc | undefined> => {
  const doc = await attempt('The title wasn’t changed.', () => api.renameDocument(id, title))
  if (doc) documentList.put(doc)
  return doc
}

export const deleteDocument = async (doc: Doc) => {
  const yes = await confirm({
    title: `Delete “${doc.title}”?`,
    body: 'The document, its versions and its images are removed for everybody. This can’t be undone.',
    action: 'Delete document',
    danger: true,
  })
  if (!yes) return
  const done = await attempt('The document wasn’t deleted.', async () => {
    await api.deleteDocument(doc.id)
    return true
  })
  if (!done) return
  documentList.remove(doc.id)
  if (window.location.pathname === documentPath(doc.id)) navigate('/')
  notify(`“${doc.title}” was deleted.`)
}
