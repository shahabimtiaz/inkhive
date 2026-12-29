import { Extension } from '@tiptap/core'
import { draftComment } from '../comment-actions'
import { type EditorUiStore, patchUi } from '../ui-state'

export const Shortcuts = Extension.create<{ ui: EditorUiStore | null }>({
  name: 'shortcuts',

  addOptions() {
    return { ui: null }
  },

  addKeyboardShortcuts(): Record<string, () => boolean> {
    const { ui } = this.options
    if (!ui) return {}
    return {
      'Mod-k': () => {
        if (!this.editor.isEditable || this.editor.isActive('codeBlock')) return false
        patchUi(ui, { editingLink: true })
        return true
      },
      'Mod-Alt-m': () => draftComment(this.editor, ui),
    }
  },
})
