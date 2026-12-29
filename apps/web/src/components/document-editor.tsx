import type { Editor } from '@tiptap/core'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { useEditor, useEditorState } from '@tiptap/react'
import { X } from 'lucide-react'
import { type MouseEvent, useEffect, useMemo, useState } from 'react'
import { errorMessage } from '../api/client'
import type { Doc, User } from '../api/types'
import { findUnsupportedTypes, FRAGMENT, repairStructure } from '../collab/document-content'
import type { DocumentSession, SessionSnapshot } from '../collab/open-document'
import { threadAt } from '../editor/comment-actions'
import { createExtensions } from '../editor/create-extensions'
import { contentSchema } from '../editor/extensions/content'
import { createEditorUi, type EditorUiStore, type Panel, patchUi } from '../editor/ui-state'
import { useDocumentSummary } from '../editor/use-document-summary'
import { usePassageTarget } from '../editor/use-passage-target'
import { useThreadHighlights, useThreads } from '../editor/use-threads'
import { useStore } from '../lib/store'
import { api } from '../services'
import { CommentsPanel } from './comments-panel'
import { ContextBar } from './context-bar'
import { DocumentHeader } from './document-header'
import { DocumentTitle } from './document-title'
import { EditorHost } from './editor-host'
import { OutlinePanel } from './outline-panel'
import { SlashMenu } from './slash-menu'
import { Toolbar } from './toolbar'
import { confirm } from './ui/confirm'
import { IconButton } from './ui/icon-button'
import { VersionPreview } from './version-preview'
import { VersionsPanel } from './versions-panel'
import { VideoDialog } from './video-dialog'

const PANEL_TITLES: Record<Panel, string> = {
  outline: 'Outline',
  comments: 'Comments',
  versions: 'Versions',
}

interface DocumentEditorProps {
  session: DocumentSession
  snapshot: SessionSnapshot
  doc: Doc
  user: User
  /** Counts restored versions, so that an open version list refreshes. */
  restoredCount: number
  onToggleSidebar: () => void
}

const editorOptions = ({ session, snapshot, user }: DocumentEditorProps, ui: EditorUiStore) => ({
  extensions: createExtensions({
    session,
    user,
    ui,
    upload: (file, signal) => api.uploadFile(session.id, file, signal),
    describeError: errorMessage,
  }),
  editable: snapshot.access === 'write',
  shouldRerenderOnTransaction: false,
  // Keeps shared content the schema cannot hold, and pauses editing, instead of deleting it.
  enableContentCheck: true,
  onContentError: ({ editor }: { editor: Editor }) => handleContentError(editor, session),
  editorProps: {
    attributes: {
      class: 'prose',
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': 'Document text',
      'data-testid': 'editor',
    },
  },
})

/** Mounted once per session, on a Y.Doc that already holds the document. */
export const DocumentEditor = (props: DocumentEditorProps) => {
  const { session, snapshot, doc, user, restoredCount, onToggleSidebar } = props
  const [ui] = useState(createEditorUi)
  const { panel, insertingVideo, activeThread, previewedVersion } = useStore(ui)
  const canWrite = snapshot.access === 'write'

  // Made once: with new options on every render, Tiptap would update the whole view every time.
  const [options] = useState(() => editorOptions(props, ui))
  const editor = useEditor(options)

  useEffect(() => {
    if (editor.isEditable !== canWrite) editor.setEditable(canWrite)
  }, [editor, canWrite])

  const summary = useDocumentSummary(editor)
  const threads = useThreads(session.ydoc)
  useThreadHighlights(threads, activeThread)
  usePassageTarget(editor, session, () => patchUi(ui, { previewedVersion: null }))
  const openThreads = useMemo(
    () => new Set(threads.filter(thread => !thread.resolvedBy).map(thread => thread.id)),
    [threads],
  )

  const onTextClick = (event: MouseEvent) => {
    const threadId = threadAt(event.target, openThreads)
    if (threadId) patchUi(ui, { activeThread: threadId, panel: 'comments' })
    else if (activeThread) patchUi(ui, { activeThread: null })
  }

  return (
    <div className="document" data-panel={panel ?? undefined}>
      <DocumentHeader
        editor={editor}
        doc={doc}
        snapshot={snapshot}
        awareness={session.awareness}
        ui={ui}
        openComments={openThreads.size}
        onToggleSidebar={onToggleSidebar}
      />
      {snapshot.connection === 'offline' && (
        <div className="banner" role="status" data-testid="offline-banner">
          <p>
            {canWrite
              ? 'The server can’t be reached. Keep writing: your changes stay on this device and are sent once it answers.'
              : 'The server can’t be reached. This is the copy kept on this device.'}
          </p>
          <button type="button" className="button" onClick={session.retryNow}>
            Try now
          </button>
        </div>
      )}
      <PausedBanner editor={editor} session={session} canWrite={canWrite} />

      <div className="document-body">
        <div className="document-main" hidden={previewedVersion !== null}>
          {canWrite && <Toolbar editor={editor} ui={ui} />}
          <div className="page" data-testid="page" onClick={event => continueBelow(event, editor)}>
            <DocumentTitle
              doc={doc}
              editor={editor}
              canWrite={canWrite}
              onRenamed={session.updateDoc}
            />
            <EditorHost editor={editor} onClick={onTextClick} />
          </div>
          <footer className="doc-footer" data-testid="word-count">
            {summary.words.toLocaleString()} {summary.words === 1 ? 'word' : 'words'},{' '}
            {summary.characters.toLocaleString()} characters
          </footer>
        </div>
        {previewedVersion && (
          <VersionPreview
            key={previewedVersion.id}
            documentId={doc.id}
            version={previewedVersion}
            canWrite={canWrite}
            onClose={() => patchUi(ui, { previewedVersion: null })}
            onRestored={() => patchUi(ui, { previewedVersion: null })}
          />
        )}
        {panel && (
          <aside className="panel" aria-label={PANEL_TITLES[panel]} data-testid={`${panel}-panel`}>
            <div className="panel-head">
              <h2>{PANEL_TITLES[panel]}</h2>
              <IconButton
                label="Close panel"
                testId="panel-close"
                onClick={() => patchUi(ui, { panel: null })}
              >
                <X />
              </IconButton>
            </div>
            <div className="panel-body">
              {panel === 'outline' && <OutlinePanel editor={editor} summary={summary} />}
              {panel === 'comments' && (
                <CommentsPanel
                  editor={editor}
                  session={session}
                  ui={ui}
                  user={user}
                  threads={threads}
                  orderInText={summary.threadIds}
                  canWrite={canWrite}
                />
              )}
              {panel === 'versions' && (
                <VersionsPanel
                  documentId={doc.id}
                  ui={ui}
                  canWrite={canWrite}
                  revision={restoredCount}
                />
              )}
            </div>
          </aside>
        )}
      </div>

      {canWrite && !previewedVersion && <ContextBar editor={editor} ui={ui} />}
      <SlashMenu editor={editor} ui={ui} />
      {insertingVideo && (
        <VideoDialog editor={editor} onClose={() => patchUi(ui, { insertingVideo: false })} />
      )}
    </div>
  )
}

const handleContentError = (editor: Editor, session: DocumentSession) => {
  const fragment = session.ydoc.getXmlFragment(FRAGMENT)
  if (findUnsupportedTypes(fragment, contentSchema)) {
    session.recheckContent()
  } else if (editor.isEditable || session.state.get().access === 'write') {
    // Usually the harmless leftover of two people deleting the last parts of a list or table.
    // Runs later because this is called while Yjs is still handing out the change.
    queueMicrotask(() => {
      if (!editor.isDestroyed) repairStructure(fragment, contentSchema)
    })
  }
}

/** Clicking the empty space under the text continues writing there. */
const continueBelow = (event: MouseEvent, editor: Editor) => {
  const isBelow = event.clientY > editor.view.dom.getBoundingClientRect().bottom
  if (event.target !== event.currentTarget || !isBelow || !editor.isEditable) return
  const { doc } = editor.state
  const last = doc.lastChild
  if (last && !(last.type.name === 'paragraph' && last.content.size === 0)) {
    editor.commands.insertContentAt(doc.content.size, { type: 'paragraph' })
  }
  editor.commands.focus('end')
}

interface PausedBannerProps {
  editor: Editor
  session: DocumentSession
  canWrite: boolean
}

const PausedBanner = ({ editor, session, canWrite }: PausedBannerProps) => {
  const isPaused = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      ySyncPluginKey.getState(e.state)?.binding.invalidContentError != null,
  })
  if (!isPaused) return null

  const repair = async () => {
    const yes = await confirm({
      title: 'Remove the damaged part?',
      body: 'Blocks that can’t be shown are deleted for everybody, with any text inside them. Save a version first if you are unsure.',
      action: 'Remove it',
      danger: true,
    })
    if (!yes || editor.isDestroyed) return
    repairStructure(session.ydoc.getXmlFragment(FRAGMENT), contentSchema, { discardContent: true })
  }
  return (
    <div className="banner" data-kind="danger" role="alert" data-testid="paused-banner">
      <p>Part of this document is damaged and can’t be shown. Editing is paused to protect it.</p>
      {canWrite && (
        <button type="button" className="button" onClick={() => void repair()}>
          Remove the damaged part
        </button>
      )}
    </div>
  )
}
