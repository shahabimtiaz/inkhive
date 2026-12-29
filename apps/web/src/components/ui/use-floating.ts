import {
  autoUpdate,
  computePosition,
  flip,
  offset,
  type Placement,
  type ReferenceElement,
  shift,
} from '@floating-ui/dom'
import { type RefObject, useLayoutEffect, useRef } from 'react'

/** Keeps the returned element next to an anchor while it is mounted. */
export const useFloating = <T extends HTMLElement>(
  getAnchor: () => ReferenceElement | null,
  placement: Placement,
  /** Change this when the anchor becomes a different one. */
  anchorKey?: unknown,
): RefObject<T | null> => {
  const ref = useRef<T>(null)
  const latest = useRef(getAnchor)
  latest.current = getAnchor

  useLayoutEffect(() => {
    const floating = ref.current
    const anchor = latest.current()
    if (!floating || !anchor) return
    return autoUpdate(anchor, floating, () => {
      void computePosition(anchor, floating, {
        placement,
        strategy: 'fixed',
        middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
      }).then(({ x, y }) => {
        floating.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
      })
    })
  }, [placement, anchorKey])

  return ref
}
