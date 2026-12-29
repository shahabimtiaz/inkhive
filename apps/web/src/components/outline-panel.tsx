import type { Editor } from '@tiptap/core'
import type { DocumentSummary, Heading } from '../editor/document-summary'

const SETTLING_FRAMES = 5

/**
 * Scrolls to an element, possibly far away. Blocks that were never on screen only have a guessed
 * height, so the target moves when they get their real one: aim again for a few frames.
 */
export const scrollIntoReach = (element: Element, framesLeft = SETTLING_FRAMES) => {
  element.scrollIntoView({ block: 'start', behavior: 'instant' })
  if (framesLeft > 0) requestAnimationFrame(() => scrollIntoReach(element, framesLeft - 1))
}

const jumpTo = (editor: Editor, { pos }: Heading) => {
  const element = editor.view.nodeDOM(pos)
  if (!(element instanceof HTMLElement)) return
  editor.chain().setTextSelection(pos + 1).focus(undefined, { scrollIntoView: false }).run()
  scrollIntoReach(element)
}

export const OutlinePanel = ({ editor, summary }: { editor: Editor; summary: DocumentSummary }) => {
  const { headings } = summary
  if (headings.length === 0) {
    return <p className="panel-empty">Headings in the document show up here, so you can jump between them.</p>
  }
  const top = Math.min(...headings.map(heading => heading.level))
  return (
    <nav aria-label="Outline">
      <ul className="outline">
        {headings.map(heading => (
          <li key={heading.pos} style={{ '--depth': heading.level - top } as React.CSSProperties}>
            <button type="button" data-testid="outline-item" onClick={() => jumpTo(editor, heading)}>
              {heading.text}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
