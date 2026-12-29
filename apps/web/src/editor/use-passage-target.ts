import type { Editor, Range as TextRange } from '@tiptap/core'
import { useEffect } from 'react'
import type { DocumentSession } from '../collab/open-document'
import { notify } from '../components/ui/toasts'
import { useStore } from '../lib/store'
import { findQuote } from './find-quote'
import { passageTarget } from './passage-target'

const HIGHLIGHT = 'passage'
const SETTLING_FRAMES = 5
/** The editor draws content a moment after it arrives. */
const LAST_LOOK_MS = 300

const clearHighlight = () => CSS.highlights?.delete(HIGHLIGHT)

/**
 * Brings the text into the upper part of the page. Blocks that were never on screen only have a
 * guessed height, so the target moves when they get their real one: aim again for a few frames.
 */
const scrollTo = (range: Range, page: Element, framesLeft = SETTLING_FRAMES) => {
  const { top, height } = page.getBoundingClientRect()
  page.scrollTop += range.getBoundingClientRect().top - top - height / 4
  if (framesLeft > 0) requestAnimationFrame(() => scrollTo(range, page, framesLeft - 1))
}

/**
 * Marks the text without selecting it: typing would replace a selection. The browser draws the mark,
 * so it changes nothing in the document and stays where it is while other people edit around it.
 */
const showPassage = (editor: Editor, { from, to }: TextRange) => {
  const { view } = editor
  const start = view.domAtPos(from, 1)
  const end = view.domAtPos(to, -1)
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  // Missing in older browsers, which then only scroll there.
  if (CSS.highlights) CSS.highlights.set(HIGHLIGHT, new Highlight(range))
  const page = view.dom.closest('.page')
  if (page) scrollTo(range, page)
}

/** Shows the passage that somebody opened this document for. `onShow` makes the text visible first. */
export const usePassageTarget = (editor: Editor, session: DocumentSession, onShow: () => void) => {
  const target = useStore(passageTarget)

  useEffect(() => {
    const { dom } = editor.view
    dom.addEventListener('pointerdown', clearHighlight)
    dom.addEventListener('keydown', clearHighlight)
    return () => {
      dom.removeEventListener('pointerdown', clearHighlight)
      dom.removeEventListener('keydown', clearHighlight)
      clearHighlight()
    }
  }, [editor])

  useEffect(() => {
    if (!target || target.documentId !== session.id) return
    clearHighlight()
    let lastLook: ReturnType<typeof setTimeout> | undefined
    const isWaiting = () => passageTarget.get() === target && !editor.isDestroyed

    const look = () => {
      if (!isWaiting() || !findQuote(editor.state.doc, target.quote)) return
      passageTarget.set(null)
      onShow()
      // Text behind a version preview has no place on the page before it is shown again. Somebody
      // may write in the meantime, so where the quote is now is looked up then.
      requestAnimationFrame(() => {
        const range = editor.isDestroyed ? null : findQuote(editor.state.doc, target.quote)
        if (range) showPassage(editor, range)
      })
    }
    // The copy on this device may be older than the answer. Once the server's is here, it is final.
    const onConnection = () => {
      if (session.state.get().connection === 'connecting' || lastLook) return
      lastLook = setTimeout(() => {
        look()
        if (!isWaiting()) return
        passageTarget.set(null)
        notify('This passage can’t be found. The document may have changed since the answer.', 'error')
      }, LAST_LOOK_MS)
    }

    look()
    onConnection()
    editor.on('update', look)
    const unsubscribe = session.state.subscribe(onConnection)
    return () => {
      clearTimeout(lastLook)
      editor.off('update', look)
      unsubscribe()
    }
    // `onShow` only sets state, and a new one must not start the search over.
  }, [editor, session, target])
}
