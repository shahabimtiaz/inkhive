import type { Editor, Range } from '@tiptap/core'
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from '@tiptap/y-tiptap'

/**
 * Remembers a range by the shared text it covers, not by numbers, so that it survives edits other
 * people make around it. The returned function gives its place now, or null once the text is gone.
 */
export const anchorRange = (editor: Editor, { from, to }: Range): (() => Range | null) => {
  const binding = () => ySyncPluginKey.getState(editor.state)!.binding
  const { type, mapping } = binding()
  const start = absolutePositionToRelativePosition(from, type, mapping)
  const end = absolutePositionToRelativePosition(to, type, mapping)
  return () => {
    const current = binding()
    const resolve = (position: typeof start) =>
      relativePositionToAbsolutePosition(current.doc, current.type, position, current.mapping)
    const [newFrom, newTo] = [resolve(start), resolve(end)]
    return newFrom !== null && newTo !== null && newFrom < newTo
      ? { from: newFrom, to: newTo }
      : null
  }
}
