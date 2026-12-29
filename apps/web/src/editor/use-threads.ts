import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type * as Y from 'yjs'
import { COMMENTS, type CommentThread, readThreads } from '../collab/comments'

export const useThreads = (ydoc: Y.Doc): CommentThread[] => {
  const source = useMemo(() => {
    const map = ydoc.getMap(COMMENTS)
    let threads = readThreads(ydoc)
    return {
      get: () => threads,
      subscribe: (listener: () => void) => {
        const onChange = () => {
          threads = readThreads(ydoc)
          listener()
        }
        map.observeDeep(onChange)
        // Catches up with anything that changed between rendering and subscribing.
        onChange()
        return () => map.unobserveDeep(onChange)
      },
    }
  }, [ydoc])
  return useSyncExternalStore(source.subscribe, source.get)
}

/**
 * Highlights commented text. The marks in the document cannot know whether their thread is open,
 * so one style sheet names the open ones; no decoration has to be computed over the document.
 */
export const useThreadHighlights = (threads: CommentThread[], active: string | null) => {
  const sheet = useMemo(() => new CSSStyleSheet(), [])
  useEffect(() => {
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(other => other !== sheet)
    }
  }, [sheet])
  useEffect(() => {
    const select = (id: string) => `.editor [data-thread-id="${CSS.escape(id)}"]`
    const open = threads.filter(thread => !thread.resolvedBy).map(thread => thread.id)
    const rules = open.length
      ? [`${open.map(select).join(',')} { background: var(--comment); cursor: pointer; }`]
      : []
    if (active && open.includes(active)) {
      rules.push(`${select(active)} { background: var(--comment-active); }`)
    }
    sheet.replaceSync(rules.join('\n'))
  }, [sheet, threads, active])
}
