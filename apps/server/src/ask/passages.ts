import { createHash } from 'node:crypto'
import { type NodeJson, toPlainText } from '../content/prosemirror.ts'
import type { NewPassage } from '../storage/storage.ts'
import { searchableWords } from './words.ts'

/** A piece of a document that is small enough to search for and to hand to a model. */
export interface Passage {
  /** The headings above the text, outermost first. */
  section: string
  text: string
}

const MIN_LENGTH = 400
const MAX_LENGTH = 1500

/** Passages normally end at a heading. Without one, about every fourth block may end one. */
const mayEndAfter = (text: string) => createHash('sha256').update(text).digest()[0]! < 64

/**
 * Splits a document at its headings, and long sections at blocks. Where a section is split depends on
 * the text around that place and not on what comes before, so an edit changes only the passages near it.
 */
export function splitIntoPassages(document: NodeJson): Passage[] {
  const passages: Passage[] = []
  const headings: { level: number; text: string }[] = []
  let lines: string[] = []
  let length = 0
  let onlyHeadings = true
  let section = ''

  const finish = () => {
    if (length > 0) passages.push({ section, text: lines.join('\n') })
    lines = []
    length = 0
    onlyHeadings = true
  }
  const add = (text: string) => {
    if (length > 0 && length + text.length > MAX_LENGTH) finish()
    if (length === 0) section = headings.map((heading) => heading.text).join(' › ')
    lines.push(text)
    length += text.length
  }

  for (const block of document.content ?? []) {
    const text = blockText(block).replaceAll('\0', '').trim()
    if (!text) continue
    if (block.type === 'heading') {
      if (!onlyHeadings) finish()
      const level = typeof block.attrs?.level === 'number' ? block.attrs.level : 1
      while (headings.length > 0 && headings.at(-1)!.level >= level) headings.pop()
      headings.push({ level, text: text.slice(0, 200) })
      add(text)
      section = headings.map((heading) => heading.text).join(' › ')
      continue
    }
    for (const part of splitLongText(text)) add(part)
    onlyHeadings = false
    if (length >= MIN_LENGTH && mayEndAfter(text)) finish()
  }
  finish()
  return passages
}

/** Like the plain text, but the cells of a table row stay together: apart they say little. */
function blockText(node: NodeJson): string {
  if (node.type === 'tableRow') {
    return (node.content ?? []).map((cell) => toPlainText(cell).replaceAll('\n', ' ')).filter(Boolean).join(' | ')
  }
  if (!node.content?.some(containsTable)) return toPlainText(node)
  return node.content.map(blockText).filter(Boolean).join('\n')
}

const containsTable = (node: NodeJson): boolean => node.type.startsWith('table') || (node.content?.some(containsTable) ?? false)

function* splitLongText(text: string): Generator<string> {
  let rest = text
  while (rest.length > MAX_LENGTH) {
    const window = rest.slice(0, MAX_LENGTH)
    const candidates = [window.lastIndexOf('\n'), window.search(/[.!?。！？]\s*[^.!?。！？]*$/) + 1, window.lastIndexOf(' ')]
    let end = candidates.find((position) => position > MAX_LENGTH / 2) ?? MAX_LENGTH
    // Never cut a character that is stored as two halves.
    if (/[\uD800-\uDBFF]/.test(rest[end - 1]!)) end--
    yield rest.slice(0, end).trim()
    rest = rest.slice(end).trim()
  }
  if (rest) yield rest
}

/** The title and headings say what a passage is about, which its own text often leaves out. */
export const withContext = (title: string, { section, text }: Passage) => [title, section, text].filter(Boolean).join('\n')

export function toStoredPassage(title: string, passage: Passage): NewPassage {
  const everything = withContext(title, passage)
  // Changing how passages are made means changing this number, so that all of them are made again.
  const hash = createHash('sha256').update(`1\0${title}\0${passage.section}\0${passage.text}`).digest('base64url')
  return { hash, words: searchableWords(everything), title, ...passage }
}
