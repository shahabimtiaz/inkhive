import { PanelLeft } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { User } from '../api/types'
import { createDocument } from '../document-actions'
import { passageTarget } from '../editor/passage-target'
import { navigate, type Route, useRoute } from '../lib/router'
import { DocumentScreen } from './document-screen'
import { Sidebar } from './sidebar'
import { StatusScreen } from './status-screen'
import { IconButton } from './ui/icon-button'

const isNarrow = () => window.matchMedia('(max-width: 800px)').matches

const Workspace = ({ user }: { user: User }) => {
  const route = useRoute()
  const [isSidebarOpen, setSidebarOpen] = useState(() => !isNarrow() || route.name === 'home')
  const toggleSidebar = () => setSidebarOpen(open => !open)

  // On a phone the list covers the document, so opening one has to close the list.
  useEffect(() => {
    if (route.name === 'document' && isNarrow()) setSidebarOpen(false)
  }, [route])
  // So does showing a passage, also in the document that is open already.
  useEffect(
    () =>
      passageTarget.subscribe(() => {
        if (passageTarget.get() && isNarrow()) setSidebarOpen(false)
      }),
    [],
  )

  return (
    <div className="workspace" data-sidebar={isSidebarOpen ? 'open' : 'closed'}>
      {isSidebarOpen && (
        <Sidebar
          user={user}
          openId={route.name === 'document' ? route.id : null}
          onClose={() => setSidebarOpen(false)}
        />
      )}
      <main className="sheet">
        <Main route={route} user={user} onToggleSidebar={toggleSidebar} />
      </main>
    </div>
  )
}

const Main = ({
  route,
  user,
  onToggleSidebar,
}: {
  route: Route
  user: User
  onToggleSidebar: () => void
}) => {
  if (route.name === 'document') {
    return (
      <DocumentScreen key={route.id} id={route.id} user={user} onToggleSidebar={onToggleSidebar} />
    )
  }
  return (
    <div className="document">
      <header className="doc-header">
        <IconButton label="Documents" testId="sidebar-toggle" onClick={onToggleSidebar}>
          <PanelLeft />
        </IconButton>
      </header>
      {route.name === 'home' ? (
        <section className="status-screen" data-testid="home">
          <h1>Pick up where you left off</h1>
          <p className="status-text">Choose a document from the list, or start a new one.</p>
          <div className="status-actions">
            <button
              type="button"
              className="button"
              data-kind="primary"
              onClick={() => void createDocument()}
            >
              New document
            </button>
          </div>
        </section>
      ) : (
        <StatusScreen
          title="There is nothing at this address"
          testId="unknown-page"
          actions={
            <button type="button" className="button" onClick={() => navigate('/')}>
              All documents
            </button>
          }
        >
          <p>Check the link, or look for the document in the list.</p>
        </StatusScreen>
      )}
    </div>
  )
}

export default Workspace
