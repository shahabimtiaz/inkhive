import { Extension, type Range } from '@tiptap/core'
import { PluginKey } from '@tiptap/pm/state'
import { Suggestion, type SuggestionProps } from '@tiptap/suggestion'
import { isChangeOrigin } from '@tiptap/extension-collaboration'
import { findSlashItems, type SlashItem } from '../slash-items'
import { type EditorUiStore, patchUi } from '../ui-state'

const key = new PluginKey('slashMenu')

/** Opens the block menu on "/". The menu itself is drawn by React from the UI state. */
export const SlashMenuTrigger = Extension.create<{ ui: EditorUiStore | null }>({
  name: 'slashMenu',

  addOptions() {
    return { ui: null }
  },

  addProseMirrorPlugins() {
    const { ui } = this.options
    if (!ui) return []

    const { editor } = this

    // The plugin hands over its items a moment after each keystroke. Somebody who types "/table"
    // and Enter in one go is faster, so acting on a key always starts from the editor itself.
    const current = () => {
      const { active, range } = key.getState(editor.state) as { active: boolean; range: Range }
      if (!active) return null
      const query = editor.state.doc.textBetween(range.from + 1, range.to)
      return { range, query, items: findSlashItems(query) }
    }
    const choose = (item: SlashItem) => {
      const match = current()
      if (!match) return
      editor.chain().focus().deleteRange(match.range).run()
      item.run(editor, ui)
    }
    const show = ({ clientRect }: SuggestionProps<SlashItem, SlashItem>) => {
      const match = current()
      if (!match) return
      const previous = ui.get().slashMenu
      patchUi(ui, {
        slashMenu: {
          items: match.items,
          query: match.query,
          selected: previous?.query === match.query ? previous.selected : 0,
          rect: () => clientRect?.() ?? null,
          choose,
        },
      })
    }

    return [
      Suggestion<SlashItem, SlashItem>({
        pluginKey: key,
        editor,
        char: '/',
        items: ({ query }) => findSlashItems(query),
        allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
        // A slash from somebody else opens nothing here, and their typing does not close the menu.
        shouldShow: ({ transaction }) =>
          editor.isEditable && (key.getState(editor.state).active || !isChangeOrigin(transaction)),
        render: () => ({
          onStart: show,
          onUpdate: show,
          onExit: () => patchUi(ui, { slashMenu: null }),
          onKeyDown: ({ event }) => {
            const match = current()
            const count = match?.items.length ?? 0
            if (!match || count === 0) return false
            const menu = ui.get().slashMenu
            const selected = menu?.query === match.query ? menu.selected : 0
            const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
            if (step && menu) {
              patchUi(ui, {
                slashMenu: { ...menu, ...match, selected: (selected + step + count) % count },
              })
              return true
            }
            if (event.key === 'Enter' || event.key === 'Tab') {
              choose(match.items[selected]!)
              return true
            }
            return false
          },
        }),
      }),
    ]
  },
})
