import type { Editor } from '@tiptap/core'
import { type MouseEvent, useLayoutEffect, useRef } from 'react'

interface EditorHostProps {
  editor: Editor
  onClick?: (event: MouseEvent) => void
}

/**
 * Puts the editor on the page. Tiptap's own component renders the whole document once more, without
 * the node views, when it unmounts: slow for long documents, and it loads images from other sites.
 */
export const EditorHost = ({ editor, onClick }: EditorHostProps) => {
  const host = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const { dom } = editor.view
    // Before each commit, however small, React notes the selection of a focused editable element by
    // walking through all of its text. The editor looks after its own selection, so hide it.
    Object.defineProperty(dom, 'contentEditable', { value: 'inherit', configurable: true })
    host.current!.append(dom)
    return () => dom.remove()
  }, [editor])

  return <div ref={host} className="editor" onClick={onClick} />
}
