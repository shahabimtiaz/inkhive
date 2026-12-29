import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * Marks the top-level block that holds the cursor, so that the styles never skip rendering it.
 * With `content-visibility: auto` a paragraph made by Enter counts as off screen until the next
 * frame, and a character typed before that frame ends up on the wrong side of the cursor.
 */
export const CurrentBlock = Extension.create({
  name: 'currentBlock',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          decorations({ doc, selection }) {
            const index = selection.$head.index(0)
            const block = doc.maybeChild(index)
            if (!block) return null
            const from = selection.$head.posAtIndex(index, 0)
            return DecorationSet.create(doc, [
              Decoration.node(from, from + block.nodeSize, { class: 'is-current' }),
            ])
          },
        },
      }),
    ]
  },
})
