import { Extension } from '@tiptap/core'
import { settleCaret } from '../../collab/settle-caret'

/**
 * Redrawing something, such as the carets of other people, must not move the own caret back to
 * where the editor last saw it.
 */
export const SettledCaret = Extension.create({
  name: 'settledCaret',

  dispatchTransaction({ transaction, next }) {
    if (!transaction.docChanged && !transaction.selectionSet) {
      settleCaret()
      const { selection } = this.editor.state
      if (!transaction.selection.eq(selection)) transaction.setSelection(selection)
    }
    next(transaction)
  },
})
