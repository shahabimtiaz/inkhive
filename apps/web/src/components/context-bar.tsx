import { type Editor, posToDOMRect } from '@tiptap/core'
import { type EditorState, NodeSelection } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import { useEditorState } from '@tiptap/react'
import {
  Bold,
  Code,
  ExternalLink,
  Highlighter,
  Italic,
  Link,
  MessageSquarePlus,
  Pencil,
  Strikethrough,
  Trash2,
  Underline,
  Unlink,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { canComment, draftComment } from '../editor/comment-actions'
import { codeLanguages } from '../editor/extensions/code-block'
import { isSafeLink } from '../editor/links'
import { type EditorUiStore, patchUi } from '../editor/ui-state'
import { useStore } from '../lib/store'
import { LinkForm } from './link-form'
import { HIGHLIGHT_COLORS } from './swatches'
import { TableControls } from './table-controls'
import { IconButton } from './ui/icon-button'
import { useFloating } from './ui/use-floating'

type Kind = 'text' | 'link' | 'image' | 'table' | 'code' | 'none'

interface Context {
  kind: Kind
  /** Range or node the bar belongs to. */
  from: number
  to: number
}

const readContext = (state: EditorState): Context => {
  const { selection, schema } = state
  const { $from, from, to, empty } = selection
  if (selection instanceof NodeSelection) {
    const isImage = selection.node.type.name === 'image'
    return { kind: isImage ? 'image' : 'none', from, to }
  }
  if ($from.parent.type.name === 'codeBlock') {
    return { kind: 'code', from: $from.before(), to: $from.after() }
  }
  if (!empty && !(selection instanceof CellSelection) && state.doc.textBetween(from, to, ' ').trim()) return { kind: 'text', from, to }
  if (schema.marks.link?.isInSet($from.marks())) return { kind: 'link', from, to }
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'table') {
      return { kind: 'table', from: $from.before(depth), to: $from.after(depth) }
    }
  }
  return { kind: 'none', from, to }
}

const anchorRect = (editor: Editor, { kind, from, to }: Context): DOMRect => {
  if (kind !== 'table' && kind !== 'code' && kind !== 'image') {
    return posToDOMRect(editor.view, from, to)
  }
  const element = editor.view.nodeDOM(from)
  if (!(element instanceof Element)) return posToDOMRect(editor.view, from, to)
  const rect = element.getBoundingClientRect()
  const area = editor.view.dom.closest('.page')?.getBoundingClientRect()
  // A tall table keeps its controls in reach after its top has scrolled away.
  const top = Math.min(Math.max(rect.top, (area?.top ?? 0) + 48), rect.bottom)
  return new DOMRect(rect.left, top, rect.width, rect.bottom - top)
}

/** Whether the person is working in the editor or in the bar, and not in the middle of a drag. */
const useEngaged = (editor: Editor, bar: React.RefObject<HTMLDivElement | null>) => {
  const [engaged, setEngaged] = useState(editor.isFocused)
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    const onFocus = () => setEngaged(true)
    const onBlur = ({ event }: { event: FocusEvent }) => {
      if (!bar.current?.contains(event.relatedTarget as Node | null)) setEngaged(false)
    }
    const onDown = () => setDragging(true)
    const onUp = () => setDragging(false)
    const { dom } = editor.view
    editor.on('focus', onFocus)
    editor.on('blur', onBlur)
    dom.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      editor.off('focus', onFocus)
      editor.off('blur', onBlur)
      dom.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [editor, bar])
  return { engaged: engaged && !dragging, leave: () => setEngaged(false) }
}

/** Controls for what is selected: text, a link, an image, a table or a code block. */
export const ContextBar = ({ editor, ui }: { editor: Editor; ui: EditorUiStore }) => {
  const context = useEditorState({ editor, selector: ({ editor: e }) => readContext(e.state) })
  const { editingLink, slashMenu } = useStore(ui)
  const bar = useRef<HTMLDivElement | null>(null)
  const { engaged, leave } = useEngaged(editor, bar)

  const isVisible = editingLink || (engaged && context.kind !== 'none' && !slashMenu)
  if (!isVisible) return null
  return (
    <ContextBarBody
      // A different kind is a different bar in a different place.
      key={editingLink ? 'link-form' : context.kind}
      editor={editor}
      ui={ui}
      context={context}
      barRef={bar}
      onLeave={leave}
    />
  )
}

interface BodyProps {
  editor: Editor
  ui: EditorUiStore
  context: Context
  barRef: React.RefObject<HTMLDivElement | null>
  onLeave: () => void
}

const ContextBarBody = ({ editor, ui, context, barRef, onLeave }: BodyProps) => {
  const { editingLink } = useStore(ui)
  const { kind } = context
  const latest = useRef(context)
  latest.current = context
  const ref = useFloating<HTMLDivElement>(
    () => ({
      getBoundingClientRect: () => anchorRect(editor, latest.current),
      contextElement: editor.view.dom,
    }),
    kind === 'link' || editingLink ? 'bottom-start' : kind === 'code' ? 'top-end' : 'top-start',
    `${context.from}:${context.to}`,
  )
  const closeLinkForm = () => patchUi(ui, { editingLink: false })

  return createPortal(
    <div
      ref={element => {
        ref.current = element
        barRef.current = element
      }}
      className="floating context-bar"
      role="toolbar"
      aria-label="Controls for the selection"
      data-testid={`context-${editingLink ? 'link-form' : kind}`}
      onMouseDown={event => {
        const { tagName } = event.target as Element
        if (tagName !== 'INPUT' && tagName !== 'SELECT') event.preventDefault()
      }}
      onBlur={event => {
        const next = event.relatedTarget as Node | null
        if (event.currentTarget.contains(next)) return
        if (editingLink) closeLinkForm()
        if (!editor.view.dom.contains(next)) onLeave()
      }}
    >
      {editingLink ? (
        <LinkForm editor={editor} onClose={closeLinkForm} />
      ) : kind === 'text' ? (
        <TextControls editor={editor} ui={ui} />
      ) : kind === 'link' ? (
        <LinkControls editor={editor} ui={ui} />
      ) : kind === 'image' ? (
        <ImageControls editor={editor} pos={context.from} key={context.from} />
      ) : kind === 'table' ? (
        <TableControls editor={editor} />
      ) : (
        <CodeControls editor={editor} />
      )}
    </div>,
    document.body,
  )
}

const TextControls = ({ editor, ui }: { editor: Editor; ui: EditorUiStore }) => {
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      highlight: e.isActive('highlight'),
      link: e.isActive('link'),
      canComment: canComment(e),
    }),
  })
  const chain = () => editor.chain().focus()
  return (
    <>
      <IconButton label="Bold" pressed={active.bold} onClick={() => chain().toggleBold().run()}>
        <Bold />
      </IconButton>
      <IconButton
        label="Italic"
        pressed={active.italic}
        onClick={() => chain().toggleItalic().run()}
      >
        <Italic />
      </IconButton>
      <IconButton
        label="Underline"
        pressed={active.underline}
        onClick={() => chain().toggleUnderline().run()}
      >
        <Underline />
      </IconButton>
      <IconButton
        label="Strikethrough"
        pressed={active.strike}
        onClick={() => chain().toggleStrike().run()}
      >
        <Strikethrough />
      </IconButton>
      <IconButton
        label="Inline code"
        pressed={active.code}
        onClick={() => chain().toggleCode().run()}
      >
        <Code />
      </IconButton>
      <IconButton
        label="Highlight"
        pressed={active.highlight}
        onClick={() =>
          active.highlight
            ? chain().unsetHighlight().run()
            : chain().setHighlight({ color: HIGHLIGHT_COLORS[0]![0] }).run()
        }
      >
        <Highlighter />
      </IconButton>
      <IconButton
        label="Link"
        pressed={active.link}
        testId="context-add-link"
        onClick={() => patchUi(ui, { editingLink: true })}
      >
        <Link />
      </IconButton>
      <button
        type="button"
        className="button"
        disabled={!active.canComment}
        data-testid="context-comment"
        onClick={() => draftComment(editor, ui)}
      >
        <MessageSquarePlus /> Comment
      </button>
    </>
  )
}

const LinkControls = ({ editor, ui }: { editor: Editor; ui: EditorUiStore }) => {
  const href = useEditorState({
    editor,
    selector: ({ editor: e }) => String(e.getAttributes('link').href ?? ''),
  })
  return (
    <>
      <span className="link-target">{href}</span>
      {isSafeLink(href) && (
        <a
          className="icon-button"
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          aria-label="Open link in a new tab"
          title="Open link in a new tab"
        >
          <ExternalLink />
        </a>
      )}
      <IconButton
        label="Edit link"
        testId="link-edit"
        onClick={() => patchUi(ui, { editingLink: true })}
      >
        <Pencil />
      </IconButton>
      <IconButton
        label="Remove link"
        testId="link-remove"
        onClick={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()}
      >
        <Unlink />
      </IconButton>
    </>
  )
}

const ImageControls = ({ editor, pos }: { editor: Editor; pos: number }) => {
  const [alt, setAlt] = useState(String(editor.state.doc.nodeAt(pos)?.attrs.alt ?? ''))
  const save = () => {
    const image = editor.state.doc.nodeAt(pos)
    if (image?.type.name !== 'image' || image.attrs.alt === alt) return
    editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'alt', alt))
  }
  return (
    <>
      <input
        className="field"
        aria-label="Description for people who can’t see the image"
        placeholder="Describe the image"
        data-testid="image-alt"
        value={alt}
        onChange={event => setAlt(event.target.value)}
        onBlur={save}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== 'Escape') return
          event.preventDefault()
          editor.commands.focus()
        }}
      />
      <IconButton
        label="Delete image"
        testId="image-delete"
        onClick={() => editor.chain().focus().deleteSelection().run()}
      >
        <Trash2 />
      </IconButton>
    </>
  )
}

const CodeControls = ({ editor }: { editor: Editor }) => {
  const language = useEditorState({
    editor,
    selector: ({ editor: e }) => String(e.getAttributes('codeBlock').language ?? ''),
  })
  const options = codeLanguages.includes(language) || !language ? codeLanguages : [language, ...codeLanguages]
  return (
    <select
      aria-label="Language of the code"
      data-testid="code-language"
      value={language}
      onChange={event =>
        editor
          .chain()
          .focus()
          .updateAttributes('codeBlock', { language: event.target.value || null })
          .run()
      }
    >
      <option value="">Plain text</option>
      {options.map(name => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  )
}
