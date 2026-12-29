import type { Quotation } from '../api/types'
import { openPassage } from '../document-actions'
import { documentPath } from '../lib/router'

/** The words of a document, with a link to where they are. */
export const QuotationText = ({ documentId, title, section, quote }: Quotation) => (
  <>
    {section && <p className="hint">{section}</p>}
    <blockquote>{quote}</blockquote>
    <a
      href={documentPath(documentId)}
      aria-label={`Open “${title}” at this passage`}
      data-testid="ask-open-source"
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return
        event.preventDefault()
        openPassage(documentId, quote)
      }}
    >
      Open at this passage →
    </a>
  </>
)
