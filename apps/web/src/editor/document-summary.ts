import type { Node } from '@tiptap/pm/model'

export interface Heading {
  level: number
  text: string
  /** Position before the heading node. */
  pos: number
}

export interface DocumentSummary {
  words: number
  characters: number
  headings: Heading[]
  /** Comment threads with text attached, in reading order. */
  threadIds: string[]
}

interface BlockSummary {
  words: number
  characters: number
  threadIds: string[]
}

// Scripts written without spaces count one word per character, as word processors do.
const WORD =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu

export const countWords = (text: string): number => text.match(WORD)?.length ?? 0

// ProseMirror nodes never change, so an unedited block is read only once.
const cache = new WeakMap<Node, BlockSummary>()

const summarizeBlock = (block: Node): BlockSummary => {
  const cached = cache.get(block)
  if (cached) return cached
  const summary: BlockSummary = { words: 0, characters: 0, threadIds: [] }
  const readTextblock = (textblock: Node) => {
    const text = textblock.textBetween(0, textblock.content.size, undefined, ' ')
    summary.words += countWords(text)
    summary.characters += text.length
    textblock.forEach(child => {
      for (const mark of child.marks) {
        if (mark.type.name === 'comment') summary.threadIds.push(String(mark.attrs.threadId))
      }
    })
  }
  if (block.isTextblock) {
    readTextblock(block)
  } else {
    block.descendants(node => {
      if (node.isTextblock) readTextblock(node)
      return !node.isTextblock
    })
  }
  cache.set(block, summary)
  return summary
}

export const summarizeDocument = (doc: Node): DocumentSummary => {
  const headings: Heading[] = []
  const threadIds = new Set<string>()
  let words = 0
  let characters = 0
  doc.forEach((block, pos) => {
    const summary = summarizeBlock(block)
    words += summary.words
    characters += summary.characters
    for (const id of summary.threadIds) threadIds.add(id)
    if (block.type.name === 'heading' && block.textContent.trim()) {
      headings.push({ level: block.attrs.level, text: block.textContent, pos })
    }
  })
  return { words, characters, headings, threadIds: [...threadIds] }
}
