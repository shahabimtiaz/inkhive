import type { Editor } from '@tiptap/core'
import { createThread, deleteThread } from '../collab/comments'
import type { User } from '../api/types'
import type * as Y from 'yjs'
import { anchorRange } from './anchors'
import { type CommentDraft, type EditorUiStore, patchUi } from './ui-state'

const MAX_QUOTE = 280

export const canComment = (editor: Editor): boolean =>
  editor.isEditable && !editor.state.selection.empty && editor.can().setMark('comment')

/** Opens the comment form for the selected text. */
export const draftComment = (editor: Editor, ui: EditorUiStore): boolean => {
  if (!canComment(editor)) return false
  const { from, to } = editor.state.selection
  const quote = editor.state.doc.textBetween(from, to, ' ').trim()
  if (!quote) return false
  patchUi(ui, {
    panel: 'comments',
    activeThread: null,
    commentDraft: {
      quote: quote.length > MAX_QUOTE ? `${quote.slice(0, MAX_QUOTE)}…` : quote,
      range: anchorRange(editor, { from, to }),
    },
  })
  return true
}

/** Starts a thread on the drafted text. Returns its id, or null when that text is gone. */
export const submitComment = (
  editor: Editor,
  ydoc: Y.Doc,
  draft: CommentDraft,
  text: string,
  author: User,
): string | null => {
  const range = draft.range()
  if (!range) return null
  const threadId = createThread(ydoc, draft.quote, text, author)
  editor.view.dispatch(
    editor.state.tr.addMark(
      range.from,
      range.to,
      editor.schema.marks.comment!.create({ threadId }),
    ),
  )
  return threadId
}

export const removeComment = (editor: Editor, ydoc: Y.Doc, threadId: string) => {
  const { tr, doc, schema } = editor.state
  const mark = schema.marks.comment!.create({ threadId })
  doc.descendants((node, pos) => {
    if (node.isInline && mark.isInSet(node.marks)) tr.removeMark(pos, pos + node.nodeSize, mark)
  })
  if (tr.docChanged) editor.view.dispatch(tr)
  deleteThread(ydoc, threadId)
}

export const threadElement = (editor: Editor, threadId: string): Element | null =>
  editor.view.dom.querySelector(`[data-thread-id="${CSS.escape(threadId)}"]`)

/** The innermost open thread at a clicked element. */
export const threadAt = (target: EventTarget | null, openIds: Set<string>): string | null => {
  let element = target instanceof Element ? target.closest('[data-thread-id]') : null
  while (element) {
    const id = element.getAttribute('data-thread-id')
    if (id && openIds.has(id)) return id
    element = element.parentElement?.closest('[data-thread-id]') ?? null
  }
  return null
}
