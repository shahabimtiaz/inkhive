import type { Editor } from '@tiptap/core'
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { type EditorUiStore, patchUi, type SlashMenuState } from '../editor/ui-state'
import { useStore } from '../lib/store'
import { useFloating } from './ui/use-floating'

export const SlashMenu = ({ editor, ui }: { editor: Editor; ui: EditorUiStore }) => {
  const { slashMenu } = useStore(ui)
  if (!slashMenu) return null
  return <SlashMenuList editor={editor} ui={ui} menu={slashMenu} />
}

const SlashMenuList = ({
  editor,
  ui,
  menu,
}: {
  editor: Editor
  ui: EditorUiStore
  menu: SlashMenuState
}) => {
  const latest = useRef(menu)
  latest.current = menu
  const ref = useFloating<HTMLDivElement>(
    () => ({
      getBoundingClientRect: () => latest.current.rect() ?? new DOMRect(),
      contextElement: editor.view.dom,
    }),
    'bottom-start',
    menu.items.length,
  )

  useEffect(() => {
    ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [ref, menu.selected])

  return createPortal(
    <div
      ref={ref}
      className="floating popover slash-menu"
      role="listbox"
      aria-label="Insert a block"
      data-testid="slash-menu"
      // Keeps the caret, and with it the menu, where it is.
      onMouseDown={event => event.preventDefault()}
    >
      {menu.items.length === 0 && <p className="menu-empty">No block with that name</p>}
      {menu.items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="option"
          aria-selected={index === menu.selected}
          className="menu-item"
          tabIndex={-1}
          data-testid={`slash-${item.id}`}
          onPointerMove={() => {
            if (index !== menu.selected) patchUi(ui, { slashMenu: { ...menu, selected: index } })
          }}
          onClick={() => menu.choose(item)}
        >
          <item.icon />
          <span>{item.title}</span>
          <small>{item.hint}</small>
        </button>
      ))}
      <span className="visually-hidden" role="status">
        {menu.items[menu.selected]?.title}
      </span>
    </div>,
    document.body,
  )
}
