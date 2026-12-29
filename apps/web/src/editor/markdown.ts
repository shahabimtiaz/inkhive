import type { JSONContent } from '@tiptap/core'
import { MarkdownManager } from '@tiptap/markdown'
import { contentExtensions, contentSchema } from './extensions/content'
import { isSafeLink } from './links'

const manager = new MarkdownManager({ extensions: contentExtensions })

const isInline = (node: JSONContent) => contentSchema.nodes[node.type ?? '']?.isInline ?? false

const withSafeMarks = (node: JSONContent): JSONContent =>
  node.marks
    ? {
        ...node,
        marks: node.marks.filter(
          mark => mark.type !== 'link' || isSafeLink(String(mark.attrs?.href ?? '')),
        ),
      }
    : node

/** Markdown puts images inside paragraphs; here they are blocks, so split the paragraph around them. */
const liftBlocks = (node: JSONContent): JSONContent[] => {
  if (!node.content) return [withSafeMarks(node)]
  const children = node.content.flatMap(liftBlocks)
  if (!contentSchema.nodes[node.type ?? '']?.isTextblock) {
    // List items have to start with a paragraph.
    const isItem = node.type === 'listItem' || node.type === 'taskItem'
    if (isItem && children[0]?.type !== 'paragraph') children.unshift({ type: 'paragraph' })
    return [{ ...node, content: children }]
  }

  const parts: JSONContent[] = []
  let run: JSONContent[] = []
  const flush = () => {
    if (run.some(child => child.type !== 'text' || child.text?.trim())) {
      parts.push({ ...node, content: run })
    }
    run = []
  }
  for (const child of children) {
    if (isInline(child)) {
      run.push(child)
    } else {
      flush()
      parts.push(child)
    }
  }
  flush()
  return parts.length ? parts : [{ ...node, content: [] }]
}

/** Parses Markdown into a document that is valid for the editor, or throws. */
export const parseMarkdown = (markdown: string): JSONContent => {
  const [parsed] = liftBlocks(manager.parse(markdown))
  const doc = contentSchema.nodeFromJSON(
    parsed?.content?.length ? parsed : { type: 'doc', content: [{ type: 'paragraph' }] },
  )
  doc.check()
  return doc.toJSON()
}

export const toMarkdown = (doc: JSONContent): string => `${manager.serialize(doc).trim()}\n`
