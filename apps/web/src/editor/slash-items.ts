import type { Editor } from '@tiptap/core'
import {
  Code2,
  Film,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Image,
  List,
  ListOrdered,
  ListTodo,
  type LucideIcon,
  Minus,
  Pilcrow,
  Quote,
  Table,
} from 'lucide-react'
import { pickImages } from './pick-files'
import { type EditorUiStore, patchUi } from './ui-state'

export interface SlashItem {
  id: string
  title: string
  hint: string
  keywords: string
  icon: LucideIcon
  run: (editor: Editor, ui: EditorUiStore) => void
}

const heading = (level: 1 | 2 | 3 | 4, icon: LucideIcon, hint: string): SlashItem => ({
  id: `heading-${level}`,
  title: `Heading ${level}`,
  hint,
  keywords: `h${level} title section`,
  icon,
  run: editor => editor.chain().focus().setHeading({ level }).run(),
})

const ITEMS: SlashItem[] = [
  {
    id: 'text',
    title: 'Text',
    hint: 'Plain paragraph',
    keywords: 'paragraph body',
    icon: Pilcrow,
    run: editor => editor.chain().focus().setParagraph().run(),
  },
  heading(1, Heading1, 'Chapter title'),
  heading(2, Heading2, 'Section title'),
  heading(3, Heading3, 'Subsection title'),
  heading(4, Heading4, 'Small title'),
  {
    id: 'bullet-list',
    title: 'Bullet list',
    hint: 'List in any order',
    keywords: 'ul unordered points',
    icon: List,
    run: editor => editor.chain().focus().toggleBulletList().run(),
  },
  {
    id: 'numbered-list',
    title: 'Numbered list',
    hint: 'List with an order',
    keywords: 'ol ordered steps',
    icon: ListOrdered,
    run: editor => editor.chain().focus().toggleOrderedList().run(),
  },
  {
    id: 'task-list',
    title: 'Task list',
    hint: 'Items to check off',
    keywords: 'todo checkbox',
    icon: ListTodo,
    run: editor => editor.chain().focus().toggleTaskList().run(),
  },
  {
    id: 'quote',
    title: 'Quote',
    hint: 'Words from somebody else',
    keywords: 'blockquote citation',
    icon: Quote,
    run: editor => editor.chain().focus().toggleBlockquote().run(),
  },
  {
    id: 'code',
    title: 'Code block',
    hint: 'With syntax colors',
    keywords: 'pre snippet program',
    icon: Code2,
    run: editor => editor.chain().focus().toggleCodeBlock().run(),
  },
  {
    id: 'table',
    title: 'Table',
    hint: 'Three by three to start',
    keywords: 'grid rows columns',
    icon: Table,
    run: editor =>
      editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: 'image',
    title: 'Image',
    hint: 'Upload from this device',
    keywords: 'picture photo upload',
    icon: Image,
    run: editor => void pickImages().then(files => editor.commands.uploadImages(files)),
  },
  {
    id: 'video',
    title: 'YouTube video',
    hint: 'Embed from a link',
    keywords: 'embed film',
    icon: Film,
    run: (_editor, ui) => patchUi(ui, { insertingVideo: true }),
  },
  {
    id: 'divider',
    title: 'Divider',
    hint: 'Line between sections',
    keywords: 'hr horizontal rule separator',
    icon: Minus,
    run: editor => editor.chain().focus().setHorizontalRule().run(),
  },
]

export const findSlashItems = (query: string): SlashItem[] => {
  const needle = query.trim().toLowerCase()
  if (!needle) return ITEMS
  const matches = (text: string) =>
    text
      .toLowerCase()
      .split(' ')
      .some(word => word.startsWith(needle))
  return ITEMS.filter(
    item =>
      item.title.toLowerCase().startsWith(needle) || matches(item.title) || matches(item.keywords),
  )
}
