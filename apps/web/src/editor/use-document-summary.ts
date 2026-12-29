import type { Editor } from '@tiptap/core'
import { useEffect, useState } from 'react'
import { type DocumentSummary, summarizeDocument } from './document-summary'

const DELAY = 300

export const useDocumentSummary = (editor: Editor): DocumentSummary => {
  const [summary, setSummary] = useState(() => summarizeDocument(editor.state.doc))
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      timer = undefined
      if (!editor.isDestroyed) setSummary(summarizeDocument(editor.state.doc))
    }
    // Not restarted by every edit, so the numbers keep moving during long stretches of typing.
    const schedule = () => {
      timer ??= setTimeout(refresh, DELAY)
    }
    refresh()
    editor.on('update', schedule)
    return () => {
      clearTimeout(timer)
      editor.off('update', schedule)
    }
  }, [editor])
  return summary
}
