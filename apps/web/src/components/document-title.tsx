import type { Editor } from '@tiptap/core'
import { useEffect, useRef, useState } from 'react'
import type { Doc } from '../api/types'
import { renameDocument } from '../document-actions'

const UNTITLED = 'Untitled'

interface DocumentTitleProps {
  doc: Doc
  editor: Editor
  canWrite: boolean
  onRenamed: (doc: Doc) => void
}

export const DocumentTitle = ({ doc, editor, canWrite, onRenamed }: DocumentTitleProps) => {
  const shown = doc.title === UNTITLED ? '' : doc.title
  const [draft, setDraft] = useState(shown)
  const field = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (document.activeElement !== field.current) setDraft(shown)
  }, [shown])
  useEffect(() => {
    document.title = `${doc.title} - Inkhive`
    return () => {
      document.title = 'Inkhive'
    }
  }, [doc.title])

  if (!canWrite) {
    return (
      <h1 className="doc-title" data-testid="document-title">
        {doc.title}
      </h1>
    )
  }

  const save = async () => {
    const title = draft.trim()
    if (title === shown) return
    const renamed = await renameDocument(doc.id, title || UNTITLED)
    if (renamed) onRenamed(renamed)
    else setDraft(shown)
  }

  return (
    <textarea
      ref={field}
      className="doc-title"
      rows={1}
      maxLength={300}
      aria-label="Document title"
      placeholder={UNTITLED}
      data-testid="document-title"
      value={draft}
      onChange={event => setDraft(event.target.value.replace(/\n/g, ' '))}
      onBlur={() => void save()}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
        event.preventDefault()
        // Tiptap's focus command waits for a frame, and quick typists would write into the title.
        editor.view.focus()
        editor.commands.setTextSelection(0)
      }}
    />
  )
}
