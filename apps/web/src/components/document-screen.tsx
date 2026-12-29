import { PanelLeft } from 'lucide-react'
import type { Doc, User } from '../api/types'
import type { DeniedReason, DocumentSession, SessionSnapshot } from '../collab/open-document'
import { useDocumentSession } from '../collab/use-document-session'
import { downloadLocalCopy } from '../editor/transfer'
import { navigate } from '../lib/router'
import { useStore } from '../lib/store'
import { auth } from '../services'
import { DocumentEditor } from './document-editor'
import { StatusScreen } from './status-screen'
import { IconButton } from './ui/icon-button'

interface DocumentScreenProps {
  id: string
  user: User
  onToggleSidebar: () => void
}

export const DocumentScreen = ({ id, user, onToggleSidebar }: DocumentScreenProps) => {
  const { session, restoredCount } = useDocumentSession(id)
  if (!session) return null
  return (
    <SessionView
      session={session}
      user={user}
      restoredCount={restoredCount}
      onToggleSidebar={onToggleSidebar}
    />
  )
}

interface SessionViewProps {
  session: DocumentSession
  user: User
  restoredCount: number
  onToggleSidebar: () => void
}

const SessionView = ({ session, user, restoredCount, onToggleSidebar }: SessionViewProps) => {
  const snapshot = useStore(session.state)
  if (snapshot.view.name === 'ready') {
    return (
      <DocumentEditor
        session={session}
        snapshot={snapshot}
        doc={snapshot.doc ?? unknownDoc(session.id)}
        user={user}
        restoredCount={restoredCount}
        onToggleSidebar={onToggleSidebar}
      />
    )
  }
  return (
    <div className="document">
      <header className="doc-header">
        <IconButton label="Documents" testId="sidebar-toggle" onClick={onToggleSidebar}>
          <PanelLeft />
        </IconButton>
      </header>
      <NotReady session={session} snapshot={snapshot} />
    </div>
  )
}

/** Stands in when an old local copy opens offline without remembering its details. */
const unknownDoc = (id: string): Doc => ({
  id,
  title: 'Untitled',
  createdAt: '',
  updatedAt: '',
  sizeBytes: 0,
  status: 'ok',
  access: 'read',
})

const DENIED: Record<DeniedReason, { title: string; text: string }> = {
  unauthorized: {
    title: 'Your session has ended',
    text: 'Log in again to continue. Changes you made are still on this device.',
  },
  forbidden: {
    title: 'You don’t have access to this document',
    text: 'Ask the person who runs this workspace to give you access.',
  },
  'not-found': {
    title: 'This document can’t be found',
    text: 'It may have been deleted, or you may not have access to it.',
  },
  quarantined: {
    title: 'This document is set aside',
    text: 'It crashed the server several times while loading, so the server stopped opening it. Nothing was deleted. An administrator can release it.',
  },
  deleted: {
    title: 'This document was deleted',
    text: 'Somebody deleted it while you had it open.',
  },
}

const NotReady = ({
  session,
  snapshot,
}: {
  session: DocumentSession
  snapshot: SessionSnapshot
}) => {
  const { view } = snapshot
  switch (view.name) {
    case 'ready':
      return null
    case 'loading':
      return (
        <StatusScreen title="Opening the document" testId="document-loading" isLoading>
          {view.step === 'device' ? 'Looking on this device…' : 'Getting it from the server…'}
        </StatusScreen>
      )
    case 'error':
      return (
        <StatusScreen
          title="The document couldn’t be opened"
          testId="document-error"
          actions={
            <button
              type="button"
              className="button"
              data-kind="primary"
              data-testid="document-retry"
              onClick={session.retryNow}
            >
              Try again
            </button>
          }
        >
          <p>{view.message}</p>
          <p>Nothing was changed.</p>
        </StatusScreen>
      )
    case 'unsupported':
      return (
        <StatusScreen
          title="This editor doesn’t support everything in this document"
          testId="document-unsupported"
        >
          <p>
            Opening it here could damage the parts below for everybody, so it stays closed. Update
            this editor, or open the document with the one that created it.
          </p>
          <ul>
            {view.types.nodes.map(name => (
              <li key={name}>
                Block: <code>{name}</code>
              </li>
            ))}
            {view.types.marks.map(name => (
              <li key={name}>
                Text style: <code>{name}</code>
              </li>
            ))}
          </ul>
        </StatusScreen>
      )
    case 'denied':
      return <Denied session={session} snapshot={snapshot} reason={view.reason} />
  }
}

const Denied = ({
  session,
  snapshot,
  reason,
}: {
  session: DocumentSession
  snapshot: SessionSnapshot
  reason: DeniedReason
}) => {
  const { title, text } = DENIED[reason]
  return (
    <StatusScreen
      title={title}
      testId={`document-${reason}`}
      actions={
        <>
          {reason === 'unauthorized' ? (
            <button
              type="button"
              className="button"
              data-kind="primary"
              onClick={auth.expire}
            >
              Log in
            </button>
          ) : (
            <button type="button" className="button" onClick={() => navigate('/')}>
              All documents
            </button>
          )}
          {snapshot.unsynced && (
            <button
              type="button"
              className="button"
              data-testid="download-local-copy"
              onClick={() => downloadLocalCopy(session.ydoc, snapshot.doc?.title ?? 'Local copy')}
            >
              Download my copy
            </button>
          )}
        </>
      }
    >
      <p>{text}</p>
      {snapshot.unsynced && (
        <p>This device has changes that never reached the server. You can download your copy.</p>
      )}
    </StatusScreen>
  )
}
