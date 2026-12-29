import type { Editor } from '@tiptap/core'
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import type * as Y from 'yjs'
import { notify } from '../components/ui/toasts'
import { FRAGMENT } from '../collab/document-content'
import { downloadFile, fileName } from '../lib/download'
import { parseMarkdown, toMarkdown } from './markdown'
import { pickMarkdown } from './pick-files'

export type ExportFormat = 'markdown' | 'html' | 'json'

const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, char => `&#${char.codePointAt(0)};`)

export const exportDocument = (editor: Editor, title: string, format: ExportFormat) => {
  if (format === 'markdown') {
    downloadFile(fileName(title, 'md'), 'text/markdown', toMarkdown(editor.getJSON()))
  } else if (format === 'json') {
    const json = JSON.stringify(editor.getJSON(), null, 2)
    downloadFile(fileName(title, 'json'), 'application/json', json)
  } else {
    const html = `<!doctype html>\n<html>\n<head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>\n<body>\n${editor.getHTML()}\n</body>\n</html>\n`
    downloadFile(fileName(title, 'html'), 'text/html', html)
  }
}

/** Saves what is on this device when the document itself can no longer be opened. */
export const downloadLocalCopy = (ydoc: Y.Doc, title: string) => {
  const json = yXmlFragmentToProsemirrorJSON(ydoc.getXmlFragment(FRAGMENT))
  downloadFile(fileName(title, 'md'), 'text/markdown', toMarkdown(json))
}

const readMarkdown = async (file: File) => {
  try {
    return parseMarkdown(await file.text())
  } catch {
    notify(`${file.name} can’t be read as Markdown.`, 'error')
    return null
  }
}

export const insertMarkdownFile = async (editor: Editor) => {
  const file = await pickMarkdown()
  const doc = file && (await readMarkdown(file))
  if (!doc?.content || editor.isDestroyed) return
  editor.chain().focus().insertContent(doc.content).run()
}

/** Asks for a Markdown file and returns it as the title and content of a new document. */
export const importMarkdownFile = async () => {
  const file = await pickMarkdown()
  const content = file && (await readMarkdown(file))
  if (!content) return null
  return { title: file.name.replace(/\.[^.]+$/, '').slice(0, 300), content }
}
