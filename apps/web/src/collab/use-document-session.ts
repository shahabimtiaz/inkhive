import { useEffect, useState } from 'react'
import { notify } from '../components/ui/toasts'
import { contentSchema } from '../editor/extensions/content'
import { api, auth, documentList } from '../services'
import { connectWith } from './connect'
import { findUnsupportedTypes } from './document-content'
import { openLocalCopy, unsyncedJournal } from './local-copy'
import { type DocumentSession, openDocument } from './open-document'
import { settleCaret } from './settle-caret'

const connect = connectWith(() => auth.get().token)

/** Opens the document while the component is mounted. */
export const useDocumentSession = (id: string) => {
  const [session, setSession] = useState<DocumentSession | null>(null)
  const [restoredCount, setRestoredCount] = useState(0)

  useEffect(() => {
    const opened = openDocument(id, {
      loadDoc: api.getDocument,
      loadState: api.getState,
      openLocalCopy,
      connect,
      findUnsupported: fragment => findUnsupportedTypes(fragment, contentSchema),
      journal: unsyncedJournal,
      beforeServerState: settleCaret,
      onRestored: () => {
        setRestoredCount(count => count + 1)
        notify('An earlier version of this document was restored.')
      },
    })
    setSession(opened)

    // The title is not part of the shared text, so look for a new one when the person comes back.
    const refreshDoc = () => {
      if (opened.state.get().view.name !== 'ready') return
      api.getDocument(id).then(opened.updateDoc, () => undefined)
    }
    // Renamed in the sidebar.
    const unsubscribe = documentList.subscribe(() => {
      const { doc } = opened.state.get()
      const listed = documentList.get().documents.find(other => other.id === id)
      if (doc && listed && listed.title !== doc.title && listed.updatedAt > doc.updatedAt) {
        opened.updateDoc(listed)
      }
    })
    window.addEventListener('online', opened.retryNow)
    window.addEventListener('focus', refreshDoc)
    return () => {
      unsubscribe()
      window.removeEventListener('online', opened.retryNow)
      window.removeEventListener('focus', refreshDoc)
      setSession(null)
      opened.destroy()
    }
  }, [id])

  return { session, restoredCount }
}
