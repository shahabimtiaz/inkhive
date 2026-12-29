import type { Editor } from '@tiptap/core'
import {
  Copy,
  FileCode2,
  FileDown,
  FileInput,
  FileJson,
  History,
  ListTree,
  MessageSquare,
  MoreHorizontal,
  PanelLeft,
  Trash2,
} from 'lucide-react'
import type { Awareness } from 'y-protocols/awareness'
import type { Doc } from '../api/types'
import { usePeers } from '../collab/presence'
import { type SaveStatus, saveStatus } from '../collab/save-status'
import type { SessionSnapshot } from '../collab/open-document'
import { exportDocument, insertMarkdownFile } from '../editor/transfer'
import { type EditorUiStore, type Panel, patchUi } from '../editor/ui-state'
import { useStore } from '../lib/store'
import { deleteDocument, duplicateDocument } from '../document-actions'
import { Cell } from './ui/cells'
import { IconButton } from './ui/icon-button'
import { MenuItem, Popover } from './ui/popover'

const STATUS: Record<SaveStatus, { text: string; title: string; fill: 'none' | 'half' | 'full' }> = {
  connecting: { text: 'Connecting', title: 'Connecting to the server', fill: 'none' },
  saving: { text: 'Saving', title: 'Sending your changes to the server', fill: 'half' },
  delayed: {
    text: 'Saving is delayed',
    title: 'The server has your changes but can’t store them yet. It keeps trying.',
    fill: 'half',
  },
  saved: { text: 'Saved', title: 'Everything is stored on the server', fill: 'full' },
  offline: {
    text: 'Offline',
    title: 'Changes are kept on this device until the server can be reached',
    fill: 'none',
  },
}

const StatusPill = ({ snapshot }: { snapshot: SessionSnapshot }) => {
  const status = saveStatus(snapshot)
  const { text, title, fill } = STATUS[status]
  const isReader = snapshot.access === 'read'
  return (
    <div className="status" data-status={status} data-testid="save-status" role="status" title={title}>
      <Cell fill={fill} />
      <span>{isReader && status === 'saved' ? 'Up to date' : text}</span>
      {status === 'offline' && <small>changes kept on this device</small>}
      {isReader && (
        <span className="badge" data-testid="read-only-badge">
          Read only
        </span>
      )}
    </div>
  )
}

const MAX_SHOWN = 5

const Presence = ({ awareness }: { awareness: Awareness }) => {
  const peers = usePeers(awareness)
  const hidden = peers.length - MAX_SHOWN
  return (
    <ul className="presence" aria-label="People here" data-testid="presence">
      {peers.slice(0, MAX_SHOWN).map(peer => (
        <li
          key={peer.id}
          className="avatar"
          style={{ '--peer': peer.color } as React.CSSProperties}
          title={peer.isSelf ? `${peer.name} (you)` : peer.name}
          data-testid="presence-avatar"
        >
          <span aria-hidden="true">{[...peer.name][0]?.toUpperCase()}</span>
          <span className="visually-hidden">{peer.isSelf ? `${peer.name}, you` : peer.name}</span>
        </li>
      ))}
      {hidden > 0 && (
        <li className="avatar" data-more title={peers.slice(MAX_SHOWN).map(p => p.name).join(', ')}>
          <span>+{hidden}</span>
        </li>
      )}
    </ul>
  )
}

const PANELS: [Panel, string, typeof ListTree][] = [
  ['outline', 'Outline', ListTree],
  ['comments', 'Comments', MessageSquare],
  ['versions', 'Versions', History],
]

interface DocumentHeaderProps {
  editor: Editor
  doc: Doc
  snapshot: SessionSnapshot
  awareness: Awareness
  ui: EditorUiStore
  openComments: number
  onToggleSidebar: () => void
}

export const DocumentHeader = (props: DocumentHeaderProps) => {
  const { editor, doc, snapshot, awareness, ui, openComments, onToggleSidebar } = props
  const { panel } = useStore(ui)
  const canWrite = snapshot.access === 'write'

  return (
    <header className="doc-header">
      <IconButton label="Documents" testId="sidebar-toggle" onClick={onToggleSidebar}>
        <PanelLeft />
      </IconButton>
      <StatusPill snapshot={snapshot} />
      <div className="spacer" />
      <Presence awareness={awareness} />
      <div className="panel-tabs" role="group" aria-label="Side panel">
        {PANELS.map(([name, label, Icon]) => (
          <IconButton
            key={name}
            label={label}
            pressed={panel === name}
            testId={`panel-${name}`}
            onClick={() => patchUi(ui, { panel: panel === name ? null : name })}
          >
            <Icon />
            {name === 'comments' && openComments > 0 && <span className="count">{openComments}</span>}
          </IconButton>
        ))}
      </div>
      <Popover
        label="Document menu"
        role="menu"
        placement="bottom-end"
        testId="document-menu"
        icon={<MoreHorizontal />}
      >
        {close => {
          const item = (action: () => unknown) => () => {
            close()
            action()
          }
          return (
            <>
              <MenuItem
                icon={<FileDown />}
                testId="export-markdown"
                onSelect={item(() => exportDocument(editor, doc.title, 'markdown'))}
              >
                Download as Markdown
              </MenuItem>
              <MenuItem
                icon={<FileCode2 />}
                testId="export-html"
                onSelect={item(() => exportDocument(editor, doc.title, 'html'))}
              >
                Download as HTML
              </MenuItem>
              <MenuItem
                icon={<FileJson />}
                testId="export-json"
                onSelect={item(() => exportDocument(editor, doc.title, 'json'))}
              >
                Download as JSON
              </MenuItem>
              <hr />
              {canWrite && (
                <MenuItem
                  icon={<FileInput />}
                  testId="insert-markdown"
                  onSelect={item(() => insertMarkdownFile(editor))}
                >
                  Insert a Markdown file
                </MenuItem>
              )}
              <MenuItem
                icon={<Copy />}
                testId="document-duplicate"
                onSelect={item(() => duplicateDocument(doc))}
              >
                Duplicate
              </MenuItem>
              {canWrite && (
                <MenuItem
                  icon={<Trash2 />}
                  danger
                  testId="document-delete"
                  onSelect={item(() => deleteDocument(doc))}
                >
                  Delete document
                </MenuItem>
              )}
            </>
          )
        }}
      </Popover>
    </header>
  )
}
