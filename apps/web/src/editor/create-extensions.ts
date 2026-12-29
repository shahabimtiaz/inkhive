import type { Extensions } from '@tiptap/core'
import { Collaboration } from '@tiptap/extension-collaboration'
import { Placeholder, Selection } from '@tiptap/extensions'
import type { User } from '../api/types'
import { FRAGMENT } from '../collab/document-content'
import type { DocumentSession } from '../collab/open-document'
import { caretFor } from './extensions/caret'
import { contentExtensions } from './extensions/content'
import { ImageUpload, type ImageUploadOptions } from './extensions/image-upload'
import { Shortcuts } from './extensions/shortcuts'
import { CurrentBlock } from './extensions/current-block'
import { SettledCaret } from './extensions/settled-caret'
import { SlashMenuTrigger } from './extensions/slash-menu'
import type { EditorUiStore } from './ui-state'

interface Options extends ImageUploadOptions {
  session: DocumentSession
  user: User
  ui: EditorUiStore
}

export const createExtensions = ({ session, user, ui, ...upload }: Options): Extensions => [
  ...contentExtensions,
  Collaboration.configure({ document: session.ydoc, field: FRAGMENT }),
  caretFor(session.awareness, user),
  SettledCaret,
  Placeholder.configure({
    placeholder: ({ node }) =>
      node.type.name === 'heading' ? 'Heading' : 'Write something, or press / for blocks',
  }),
  // Keeps the selected text marked while a form such as the comment box has the focus.
  Selection,
  ImageUpload.configure(upload),
  CurrentBlock,
  SlashMenuTrigger.configure({ ui }),
  Shortcuts.configure({ ui }),
]
