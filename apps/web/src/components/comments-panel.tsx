import type { Editor } from '@tiptap/core'
import { Check, RotateCcw, Trash2 } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import type { User } from '../api/types'
import { addReply, type CommentThread, setResolved, sortThreads } from '../collab/comments'
import type { DocumentSession } from '../collab/open-document'
import { colorOf } from '../collab/presence'
import { removeComment, submitComment, threadElement } from '../editor/comment-actions'
import { type EditorUiStore, patchUi } from '../editor/ui-state'
import { useStore } from '../lib/store'
import { fullTime, relativeTime } from '../lib/time'
import { scrollIntoReach } from './outline-panel'
import { confirm } from './ui/confirm'
import { IconButton } from './ui/icon-button'
import { notify } from './ui/toasts'

interface CommentsPanelProps {
  editor: Editor
  session: DocumentSession
  ui: EditorUiStore
  user: User
  threads: CommentThread[]
  orderInText: string[]
  canWrite: boolean
}

export const CommentsPanel = (props: CommentsPanelProps) => {
  const { editor, session, ui, user, threads, orderInText, canWrite } = props
  const { commentDraft } = useStore(ui)
  const { open, resolved } = sortThreads(threads, orderInText)

  const start = (text: string) => {
    if (!commentDraft) return
    const threadId = submitComment(editor, session.ydoc, commentDraft, text, user)
    if (!threadId) notify('The text you wanted to comment on is gone.', 'error')
    patchUi(ui, { commentDraft: null, activeThread: threadId })
  }

  const card = (thread: CommentThread) => (
    <ThreadCard
      key={thread.id}
      {...props}
      thread={thread}
      isDetached={!orderInText.includes(thread.id)}
    />
  )

  return (
    <div className="threads">
      {commentDraft && (
        <div className="thread" data-active="true">
          <blockquote>{commentDraft.quote}</blockquote>
          <CommentForm
            label="Comment"
            action="Comment"
            testId="comment"
            autoFocus
            onSubmit={start}
            onCancel={() => {
              patchUi(ui, { commentDraft: null })
              editor.commands.focus()
            }}
          />
        </div>
      )}
      {open.map(card)}
      {open.length === 0 && !commentDraft && (
        <p className="panel-empty">
          {canWrite
            ? 'No open comments. Select some text and choose Comment to start one.'
            : 'No open comments.'}
        </p>
      )}
      {resolved.length > 0 && (
        <details className="resolved">
          <summary data-testid="comments-resolved">Resolved ({resolved.length})</summary>
          {resolved.map(card)}
        </details>
      )}
    </div>
  )
}

interface ThreadCardProps extends CommentsPanelProps {
  thread: CommentThread
  /** The commented text no longer exists. */
  isDetached: boolean
}

const ThreadCard = ({ editor, session, ui, user, thread, isDetached, canWrite }: ThreadCardProps) => {
  const { ydoc } = session
  const { activeThread } = useStore(ui)
  const isActive = activeThread === thread.id
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    if (isActive) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [isActive])

  const showInText = () => {
    patchUi(ui, { activeThread: thread.id })
    const element = threadElement(editor, thread.id)
    if (element) scrollIntoReach(element)
  }

  const remove = async () => {
    const yes = await confirm({
      title: 'Delete this thread?',
      body: 'The comment and all its replies are removed for everybody.',
      action: 'Delete thread',
      danger: true,
    })
    if (!yes || editor.isDestroyed) return
    removeComment(editor, ydoc, thread.id)
    if (isActive) patchUi(ui, { activeThread: null })
  }

  return (
    <article
      ref={ref}
      className="thread"
      data-active={isActive}
      data-testid="comment-thread"
      aria-label={`Comment by ${thread.messages[0]!.authorName}`}
      onClick={() => {
        if (!isActive) showInText()
      }}
    >
      <button
        type="button"
        className="thread-quote"
        title={isDetached ? undefined : 'Show in the text'}
        disabled={isDetached}
        data-testid="comment-quote"
        onClick={showInText}
      >
        {thread.quote || 'Commented text'}
      </button>
      {isDetached && <p className="hint">This text is no longer in the document.</p>}
      {thread.messages.map(message => (
        <div className="message" key={message.id}>
          <p className="message-author">
            <strong style={{ '--peer': colorOf(message.authorId) } as React.CSSProperties}>
              {message.authorName}
            </strong>
            <time dateTime={message.createdAt} title={fullTime(message.createdAt)}>
              {relativeTime(message.createdAt)}
            </time>
          </p>
          <p className="message-text">{message.text}</p>
        </div>
      ))}
      {thread.resolvedBy && <p className="hint">Resolved by {thread.resolvedBy}</p>}
      {canWrite && (
        <div className="thread-actions">
          {thread.resolvedBy ? (
            <button
              type="button"
              className="button"
              data-testid="comment-reopen"
              onClick={() => setResolved(ydoc, thread.id, null)}
            >
              <RotateCcw /> Reopen
            </button>
          ) : (
            <button
              type="button"
              className="button"
              data-testid="comment-resolve"
              onClick={() => setResolved(ydoc, thread.id, user.name)}
            >
              <Check /> Resolve
            </button>
          )}
          <IconButton label="Delete thread" testId="comment-delete" onClick={() => void remove()}>
            <Trash2 />
          </IconButton>
        </div>
      )}
      {canWrite && isActive && !thread.resolvedBy && (
        <CommentForm
          label="Reply"
          action="Reply"
          testId="reply"
          onSubmit={text => addReply(ydoc, thread.id, text, user)}
        />
      )}
    </article>
  )
}

interface CommentFormProps {
  label: string
  action: string
  testId: string
  autoFocus?: boolean
  onSubmit: (text: string) => void
  onCancel?: () => void
}

const CommentForm = ({ label, action, testId, autoFocus, onSubmit, onCancel }: CommentFormProps) => {
  const [text, setText] = useState('')
  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    if (!text.trim()) return
    onSubmit(text.trim())
    setText('')
  }
  return (
    <form className="comment-form" onSubmit={submit}>
      <textarea
        className="field"
        rows={2}
        maxLength={5_000}
        aria-label={label}
        placeholder={`${label}…`}
        autoFocus={autoFocus}
        data-testid={`${testId}-input`}
        value={text}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit()
          if (event.key === 'Escape') onCancel?.()
        }}
      />
      <div className="comment-form-actions">
        {onCancel && (
          <button type="button" className="button" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button
          type="submit"
          className="button"
          data-kind="primary"
          disabled={!text.trim()}
          data-testid={`${testId}-submit`}
        >
          {action}
        </button>
      </div>
    </form>
  )
}
