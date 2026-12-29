import type { ChainedCommands, Editor } from '@tiptap/core'
import { useEditorState } from '@tiptap/react'
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  Code,
  Code2,
  Film,
  Highlighter,
  Image,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  MessageSquarePlus,
  Minus,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Subscript,
  Superscript,
  Table,
  Underline,
  Undo2,
} from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react'
import { draftComment } from '../editor/comment-actions'
import { pickImages } from '../editor/pick-files'
import { type EditorUiStore, patchUi } from '../editor/ui-state'
import { keys } from '../lib/platform'
import { HIGHLIGHT_COLORS, Swatches, TEXT_COLORS } from './swatches'
import { IconButton } from './ui/icon-button'
import { MenuItem, Popover } from './ui/popover'

const FONTS = [
  ['', 'Default font'],
  ['Avenir Next, Segoe UI, Calibri, sans-serif', 'Sans serif'],
  ['Georgia, Cambria, serif', 'Serif'],
  ['Menlo, Consolas, monospace', 'Monospace'],
] as const

const SIZES = ['12px', '14px', '16px', '18px', '20px', '24px', '30px', '36px']

const ALIGNMENTS = [
  ['left', 'Align left', AlignLeft],
  ['center', 'Align center', AlignCenter],
  ['right', 'Align right', AlignRight],
  ['justify', 'Justify', AlignJustify],
] as const

const readState = ({ editor }: { editor: Editor }) => {
  const style = editor.getAttributes('textStyle')
  const { level } = editor.getAttributes('heading')
  return {
    block: editor.isActive('heading') ? `h${level}` : 'p',
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    underline: editor.isActive('underline'),
    strike: editor.isActive('strike'),
    code: editor.isActive('code'),
    subscript: editor.isActive('subscript'),
    superscript: editor.isActive('superscript'),
    link: editor.isActive('link'),
    bulletList: editor.isActive('bulletList'),
    orderedList: editor.isActive('orderedList'),
    taskList: editor.isActive('taskList'),
    blockquote: editor.isActive('blockquote'),
    codeBlock: editor.isActive('codeBlock'),
    align: ALIGNMENTS.find(([align]) => editor.isActive({ textAlign: align }))?.[0] ?? 'left',
    color: (style.color as string | null) ?? null,
    highlight: editor.isActive('highlight')
      ? ((editor.getAttributes('highlight').color as string | null) ?? HIGHLIGHT_COLORS[0]![0])
      : null,
    font: (style.fontFamily as string | null) ?? '',
    size: (style.fontSize as string | null) ?? '',
    hasSelection: !editor.state.selection.empty,
    canUndo: editor.can().undo(),
    canRedo: editor.can().redo(),
  }
}

export const Toolbar = ({ editor, ui }: { editor: Editor; ui: EditorUiStore }) => {
  const state = useEditorState({ editor, selector: readState })
  const run = (change: (chain: ChainedCommands) => ChainedCommands) =>
    change(editor.chain().focus()).run()

  const toggle = (
    name: keyof typeof state,
    label: string,
    icon: ReactNode,
    change: (chain: ChainedCommands) => ChainedCommands,
    shortcut?: string,
  ) => (
    <IconButton
      label={label}
      shortcut={shortcut && keys(shortcut)}
      pressed={state[name] === true}
      testId={`toolbar-${name}`}
      onClick={() => run(change)}
    >
      {icon}
    </IconButton>
  )

  return (
    <RovingToolbar label="Formatting">
      <div className="toolbar-group">
        <IconButton
          label="Undo"
          shortcut={keys('Mod-Z')}
          testId="toolbar-undo"
          disabled={!state.canUndo}
          onClick={() => run(chain => chain.undo())}
        >
          <Undo2 />
        </IconButton>
        <IconButton
          label="Redo"
          shortcut={keys('Mod-Shift-Z')}
          testId="toolbar-redo"
          disabled={!state.canRedo}
          onClick={() => run(chain => chain.redo())}
        >
          <Redo2 />
        </IconButton>
      </div>

      <div className="toolbar-group">
        <select
          aria-label="Block type"
          data-testid="toolbar-block"
          value={state.block}
          onChange={({ target: { value } }) =>
            run(chain =>
              value === 'p'
                ? chain.setParagraph()
                : chain.setHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 | 4 }),
            )
          }
        >
          <option value="p">Text</option>
          {[1, 2, 3, 4].map(level => (
            <option key={level} value={`h${level}`}>
              Heading {level}
            </option>
          ))}
          {/^h[56]$/.test(state.block) && (
            <option value={state.block}>Heading {state.block.slice(1)}</option>
          )}
        </select>
        <select
          aria-label="Font"
          data-testid="toolbar-font"
          value={state.font}
          onChange={({ target: { value } }) =>
            run(chain => (value ? chain.setFontFamily(value) : chain.unsetFontFamily()))
          }
        >
          {FONTS.map(([value, label]) => (
            <option key={label} value={value}>
              {label}
            </option>
          ))}
          {!FONTS.some(([value]) => value === state.font) && (
            <option value={state.font}>{state.font.split(',')[0]}</option>
          )}
        </select>
        <select
          aria-label="Font size"
          data-testid="toolbar-size"
          value={state.size}
          onChange={({ target: { value } }) =>
            run(chain => (value ? chain.setFontSize(value) : chain.unsetFontSize()))
          }
        >
          <option value="">Size</option>
          {[...new Set([...SIZES, state.size])].filter(Boolean).map(size => (
            <option key={size} value={size}>
              {size.replace('px', '')}
            </option>
          ))}
        </select>
      </div>

      <div className="toolbar-group">
        {toggle('bold', 'Bold', <Bold />, chain => chain.toggleBold(), 'Mod-B')}
        {toggle('italic', 'Italic', <Italic />, chain => chain.toggleItalic(), 'Mod-I')}
        {toggle('underline', 'Underline', <Underline />, chain => chain.toggleUnderline(), 'Mod-U')}
        {toggle(
          'strike',
          'Strikethrough',
          <Strikethrough />,
          chain => chain.toggleStrike(),
          'Mod-Shift-S',
        )}
        {toggle('code', 'Inline code', <Code />, chain => chain.toggleCode(), 'Mod-E')}
        {toggle('superscript', 'Superscript', <Superscript />, chain => chain.toggleSuperscript())}
        {toggle('subscript', 'Subscript', <Subscript />, chain => chain.toggleSubscript())}
        <Popover
          label="Text color"
          testId="toolbar-color"
          className="color-button"
          style={{ '--picked': state.color ?? 'currentColor' } as React.CSSProperties}
          icon={<Baseline />}
        >
          {close => (
            <Swatches
              colors={TEXT_COLORS}
              current={state.color}
              onPick={color => {
                run(chain => (color ? chain.setColor(color) : chain.unsetColor()))
                close()
              }}
            />
          )}
        </Popover>
        <Popover
          label="Highlight"
          testId="toolbar-highlight"
          className="color-button"
          style={{ '--picked': state.highlight ?? 'transparent' } as React.CSSProperties}
          icon={<Highlighter />}
        >
          {close => (
            <Swatches
              colors={HIGHLIGHT_COLORS}
              current={state.highlight}
              onPick={color => {
                run(chain => (color ? chain.setHighlight({ color }) : chain.unsetHighlight()))
                close()
              }}
            />
          )}
        </Popover>
        <IconButton
          label="Clear formatting"
          testId="toolbar-clear"
          onClick={() =>
            // Comments are marks too, and must survive this.
            run(chain =>
              chain
                .unsetBold()
                .unsetItalic()
                .unsetUnderline()
                .unsetStrike()
                .unsetCode()
                .unsetSuperscript()
                .unsetSubscript()
                .unsetHighlight()
                .unsetMark('textStyle'),
            )
          }
        >
          <RemoveFormatting />
        </IconButton>
      </div>

      <div className="toolbar-group">
        {toggle(
          'bulletList',
          'Bullet list',
          <List />,
          chain => chain.toggleBulletList(),
          'Mod-Shift-8',
        )}
        {toggle(
          'orderedList',
          'Numbered list',
          <ListOrdered />,
          chain => chain.toggleOrderedList(),
          'Mod-Shift-7',
        )}
        {toggle(
          'taskList',
          'Task list',
          <ListTodo />,
          chain => chain.toggleTaskList(),
          'Mod-Shift-9',
        )}
        {toggle(
          'blockquote',
          'Quote',
          <Quote />,
          chain => chain.toggleBlockquote(),
          'Mod-Shift-B',
        )}
        {toggle(
          'codeBlock',
          'Code block',
          <Code2 />,
          chain => chain.toggleCodeBlock(),
          'Mod-Alt-C',
        )}
        <AlignmentMenu align={state.align} onPick={align => run(c => c.setTextAlign(align))} />
      </div>

      <div className="toolbar-group">
        <IconButton
          label="Link"
          shortcut={keys('Mod-K')}
          testId="toolbar-link"
          pressed={state.link}
          onClick={() => patchUi(ui, { editingLink: true })}
        >
          <Link />
        </IconButton>
        <IconButton
          label="Comment"
          shortcut={keys('Mod-Alt-M')}
          testId="toolbar-comment"
          disabled={!state.hasSelection}
          onClick={() => draftComment(editor, ui)}
        >
          <MessageSquarePlus />
        </IconButton>
        <IconButton
          label="Image"
          testId="toolbar-image"
          onClick={() => void pickImages().then(files => editor.commands.uploadImages(files))}
        >
          <Image />
        </IconButton>
        <IconButton
          label="Table"
          testId="toolbar-table"
          onClick={() =>
            run(chain => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }))
          }
        >
          <Table />
        </IconButton>
        <IconButton
          label="YouTube video"
          testId="toolbar-video"
          onClick={() => patchUi(ui, { insertingVideo: true })}
        >
          <Film />
        </IconButton>
        <IconButton
          label="Divider"
          testId="toolbar-divider"
          onClick={() => run(chain => chain.setHorizontalRule())}
        >
          <Minus />
        </IconButton>
      </div>
    </RovingToolbar>
  )
}

const AlignmentMenu = ({ align, onPick }: { align: string; onPick: (align: string) => void }) => {
  const [, , CurrentIcon] = ALIGNMENTS.find(([value]) => value === align)!
  return (
    <Popover label="Alignment" role="menu" testId="toolbar-align" icon={<CurrentIcon />}>
      {close =>
        ALIGNMENTS.map(([value, label, Icon]) => (
          <MenuItem
            key={value}
            icon={<Icon />}
            checked={value === align}
            testId={`align-${value}`}
            onSelect={() => {
              onPick(value)
              close()
            }}
          >
            {label}
          </MenuItem>
        ))
      }
    </Popover>
  )
}

const CONTROLS = 'button:not(:disabled), select'

/** One tab stop for the whole toolbar; the arrow keys move inside it. */
const RovingToolbar = ({ label, children }: { label: string; children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null)

  const setTabStop = (stop?: Element) => {
    const controls = [...ref.current!.querySelectorAll<HTMLElement>(CONTROLS)]
    const current = stop ?? controls.find(control => control.getAttribute('tabindex') === '0') ?? controls[0]
    for (const control of controls) control.tabIndex = control === current ? 0 : -1
  }
  // Without dependencies: every render may have disabled the control that was the tab stop.
  useEffect(() => {
    const focused = document.activeElement
    setTabStop(focused && ref.current?.contains(focused) ? focused : undefined)
  })

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    const controls = [...ref.current!.querySelectorAll<HTMLElement>(CONTROLS)]
    const index = controls.indexOf(document.activeElement as HTMLElement)
    if (index < 0) return
    event.preventDefault()
    controls[(index + step + controls.length) % controls.length]!.focus()
  }

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={label}
      className="toolbar"
      data-testid="toolbar"
      onKeyDown={onKeyDown}
      onFocus={event => setTabStop(event.target)}
      // Clicking a button must not take the selection away from the text.
      onMouseDown={event => {
        if (!(event.target instanceof HTMLSelectElement)) event.preventDefault()
      }}
    >
      {children}
    </div>
  )
}
