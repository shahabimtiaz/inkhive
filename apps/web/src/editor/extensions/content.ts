import { getSchema, type Extensions } from '@tiptap/core'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Subscript } from '@tiptap/extension-subscript'
import { Superscript } from '@tiptap/extension-superscript'
import { TableKit } from '@tiptap/extension-table'
import { TextAlign } from '@tiptap/extension-text-align'
import { TextStyleKit } from '@tiptap/extension-text-style'
import { Markdown } from '@tiptap/markdown'
import { StarterKit } from '@tiptap/starter-kit'
import { isSafeLink } from '../links'
import { CodeBlock } from './code-block'
import { CommentMark } from './comment-mark'
import { Image } from './image'
import { Youtube } from './youtube'

/** Everything that defines what a document may contain. Shared by the editor and version previews. */
export const contentExtensions: Extensions = [
  StarterKit.configure({
    codeBlock: false,
    // Yjs keeps the history, so that undo only takes back your own edits.
    undoRedo: false,
    // Would write to the shared document merely because somebody opened it.
    trailingNode: false,
    link: {
      openOnClick: 'whenNotEditable',
      defaultProtocol: 'https',
      isAllowedUri: isSafeLink,
      HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow' },
    },
    dropcursor: { color: false, class: 'drop-cursor' },
  }),
  CodeBlock,
  Subscript,
  Superscript,
  Highlight.configure({ multicolor: true }),
  TextStyleKit,
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit.configure({ table: { resizable: true } }),
  Image,
  Youtube,
  CommentMark,
  Markdown,
]

export const contentSchema = getSchema(contentExtensions)
