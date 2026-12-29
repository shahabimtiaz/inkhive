import {
  Copy,
  FileInput,
  MessageCircleQuestionMark,
  Monitor,
  Moon,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Sun,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Doc, User } from '../api/types'
import {
  createDocument,
  deleteDocument,
  duplicateDocument,
  renameDocument,
} from '../document-actions'
import { importMarkdownFile } from '../editor/transfer'
import { documentPath, navigate } from '../lib/router'
import { useStore } from '../lib/store'
import { type ThemeChoice, themeChoice } from '../lib/theme'
import { relativeTime } from '../lib/time'
import { logOut } from '../log-out'
import { ask, contradictions, documentList } from '../services'
import { AskPanel } from './ask-panel'
import { ContradictionsPanel } from './contradictions-panel'
import { Logo } from './ui/cells'
import { IconButton } from './ui/icon-button'
import { InlineEdit } from './ui/inline-edit'
import { MenuItem, Popover } from './ui/popover'

const SEARCH_DELAY = 250

interface SidebarProps {
  user: User
  openId: string | null
  onClose: () => void
}

export const Sidebar = ({ user, openId, onClose }: SidebarProps) => {
  const { isEnabled, isOpen } = useStore(ask)
  const { isOpen: isComparing } = useStore(contradictions)

  useEffect(() => {
    void ask.checkEnabled()
  }, [])

  return (
    <aside className="sidebar" aria-label="Documents" data-testid="sidebar">
      <div className="sidebar-head">
        <a
          href="/"
          aria-label="Inkhive, all documents"
          onClick={event => {
            event.preventDefault()
            navigate('/')
          }}
        >
          <Logo />
        </a>
        <IconButton label="Close documents" className="sidebar-close" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      {!isEnabled || !isOpen ? (
        <Documents openId={openId} canAsk={isEnabled} />
      ) : isComparing ? (
        <ContradictionsPanel />
      ) : (
        <AskPanel />
      )}
      <Account user={user} />
    </aside>
  )
}

const Documents = ({ openId, canAsk }: { openId: string | null; canAsk: boolean }) => {
  const list = useStore(documentList)
  const [query, setQuery] = useState(list.query)

  useEffect(() => {
    void documentList.refresh()
    const onFocus = () => void documentList.refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])
  useEffect(() => {
    const timer = setTimeout(() => documentList.search(query.trim()), SEARCH_DELAY)
    return () => clearTimeout(timer)
  }, [query])

  const importMarkdown = async () => {
    const input = await importMarkdownFile()
    if (input) await createDocument(input)
  }

  return (
    <>
      <div className="sidebar-actions">
        <button
          type="button"
          className="button"
          data-kind="primary"
          data-testid="new-document"
          onClick={() => void createDocument()}
        >
          <Plus /> New document
        </button>
        <IconButton
          label="Import a Markdown file"
          testId="import-markdown"
          onClick={() => void importMarkdown()}
        >
          <FileInput />
        </IconButton>
      </div>
      <div className="search-row">
        <label className="search">
          <Search aria-hidden="true" />
          <input
            type="search"
            aria-label="Search documents"
            placeholder="Search documents"
            maxLength={200}
            data-testid="document-search"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        </label>
        {canAsk && (
          <button
            type="button"
            className="button"
            title="Ask your documents a question"
            data-testid="ask-open"
            onClick={ask.open}
          >
            <MessageCircleQuestionMark /> Ask
          </button>
        )}
      </div>

      <nav className="doc-list" aria-label="Document list" aria-busy={list.status === 'loading'}>
        <ul data-testid="document-list">
          {list.documents.map(doc => (
            <DocumentRow key={doc.id} doc={doc} isOpen={doc.id === openId} />
          ))}
        </ul>
        {list.status === 'error' && (
          <div className="panel-empty" role="alert">
            <p>The list can’t be loaded. {list.error}</p>
            <button type="button" className="button" onClick={() => void documentList.refresh()}>
              Try again
            </button>
          </div>
        )}
        {list.status === 'ready' && list.documents.length === 0 && (
          <p className="panel-empty">
            {list.query ? `Nothing matches “${list.query}”.` : 'Your documents will be listed here.'}
          </p>
        )}
        {list.nextCursor && (
          <button
            type="button"
            className="button"
            data-testid="load-more"
            disabled={list.status === 'loading'}
            onClick={() => void documentList.loadMore()}
          >
            {list.status === 'loading' ? 'Loading…' : 'Show more'}
          </button>
        )}
      </nav>
    </>
  )
}

const DocumentRow = ({ doc, isOpen }: { doc: Doc; isOpen: boolean }) => {
  const [isRenaming, setRenaming] = useState(false)
  const path = documentPath(doc.id)

  if (isRenaming) {
    return (
      <li className="doc-row">
        <InlineEdit
          value={doc.title}
          label="Document title"
          maxLength={300}
          testId="document-rename-input"
          onSave={title => void renameDocument(doc.id, title)}
          onDone={() => setRenaming(false)}
        />
      </li>
    )
  }
  return (
    <li className="doc-row" data-active={isOpen} data-testid="document-row">
      <a
        href={path}
        aria-current={isOpen ? 'page' : undefined}
        onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return
          event.preventDefault()
          navigate(path)
        }}
      >
        <span className="doc-row-title">{doc.title}</span>
        <small>
          {doc.status === 'quarantined' ? (
            <span className="badge" data-kind="danger" data-testid="quarantined-badge">
              Set aside
            </span>
          ) : (
            relativeTime(doc.updatedAt)
          )}
          {doc.access === 'read' && <span className="badge">Read only</span>}
        </small>
      </a>
      <Popover
        label={`Actions for ${doc.title}`}
        role="menu"
        testId="document-row-menu"
        icon={<MoreHorizontal />}
      >
        {close => (
          <>
            {doc.access === 'write' && (
              <MenuItem
                icon={<Pencil />}
                testId="row-rename"
                onSelect={() => {
                  close()
                  setRenaming(true)
                }}
              >
                Rename
              </MenuItem>
            )}
            <MenuItem
              icon={<Copy />}
              testId="row-duplicate"
              onSelect={() => {
                close()
                void duplicateDocument(doc)
              }}
            >
              Duplicate
            </MenuItem>
            {doc.access === 'write' && (
              <MenuItem
                icon={<Trash2 />}
                danger
                testId="row-delete"
                onSelect={() => {
                  close()
                  void deleteDocument(doc)
                }}
              >
                Delete
              </MenuItem>
            )}
          </>
        )}
      </Popover>
    </li>
  )
}

const THEMES: [ThemeChoice, string, typeof Sun][] = [
  ['light', 'Light', Sun],
  ['dark', 'Dark', Moon],
  ['system', 'Same as this device', Monitor],
]

const Account = ({ user }: { user: User }) => {
  const theme = useStore(themeChoice)
  const [, , ThemeIcon] = THEMES.find(([choice]) => choice === theme)!
  return (
    <div className="account">
      <span className="account-name" title={user.name}>
        {user.name}
      </span>
      <Popover
        label="Theme"
        role="menu"
        placement="top-end"
        testId="theme-menu"
        icon={<ThemeIcon />}
      >
        {close =>
          THEMES.map(([choice, label, Icon]) => (
            <MenuItem
              key={choice}
              icon={<Icon />}
              checked={choice === theme}
              testId={`theme-${choice}`}
              onSelect={() => {
                themeChoice.set(choice)
                close()
              }}
            >
              {label}
            </MenuItem>
          ))
        }
      </Popover>
      <button type="button" className="button" data-testid="log-out" onClick={() => void logOut()}>
        Log out
      </button>
    </div>
  )
}
