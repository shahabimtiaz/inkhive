import { createHash } from 'node:crypto'
import * as Y from 'yjs'
import { AppError } from '../errors.ts'

/** The shared type Tiptap's Collaboration extension binds to unless told otherwise. */
export const CONTENT_FIELD = 'default'

export interface MarkJson {
  type: string
  attrs?: Record<string, unknown>
}

export interface NodeJson {
  type: string
  attrs?: Record<string, unknown>
  content?: NodeJson[]
  text?: string
  marks?: MarkJson[]
}

export class InvalidContentError extends AppError {
  constructor(message: string) {
    super(400, 'bad_request', message)
  }
}

// Marks that may overlap themselves are stored as `name--hash` by y-prosemirror.
const HASHED_MARK = /^(.*)--[a-zA-Z0-9+/=]{8}$/
const MAX_DEPTH = 100

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Sorted keys and no empty values, so that equal content always serializes the same. */
function canonicalAttrs(attrs: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  const entries = Object.entries(attrs ?? {})
    .filter(([, value]) => value !== null && value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
  return entries.length ? Object.fromEntries(entries) : undefined
}

function parseAttrs(value: unknown, where: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null) return undefined
  if (!isObject(value)) throw new InvalidContentError(`${where}: "attrs" must be an object`)
  return canonicalAttrs(value)
}

function parseNode(value: unknown, depth: number): NodeJson {
  if (depth > MAX_DEPTH) throw new InvalidContentError(`Content is nested more than ${MAX_DEPTH} levels deep`)
  if (!isObject(value) || typeof value.type !== 'string' || value.type === '') {
    throw new InvalidContentError('Every node needs a "type"')
  }
  const node: NodeJson = { type: value.type }

  if (node.type === 'text') {
    if (typeof value.text !== 'string' || value.text === '') {
      throw new InvalidContentError('Text nodes need a non-empty "text"')
    }
    node.text = value.text
    if (value.marks !== undefined) {
      if (!Array.isArray(value.marks)) throw new InvalidContentError('"marks" must be a list')
      const marks = value.marks.map((mark: unknown): MarkJson => {
        if (!isObject(mark) || typeof mark.type !== 'string') throw new InvalidContentError('Every mark needs a "type"')
        const attrs = parseAttrs(mark.attrs, mark.type)
        return attrs ? { type: mark.type, attrs } : { type: mark.type }
      })
      if (marks.length) node.marks = marks
    }
    return node
  }

  const attrs = parseAttrs(value.attrs, node.type)
  if (attrs) node.attrs = attrs
  if (value.content !== undefined) {
    if (!Array.isArray(value.content)) throw new InvalidContentError(`${node.type}: "content" must be a list`)
    if (value.content.length) node.content = value.content.map((child) => parseNode(child, depth + 1))
  }
  return node
}

/** Checks the shape of Tiptap JSON. Node names are not checked: only the editor knows its schema. */
export function parseDocument(value: unknown): NodeJson[] {
  const root = parseNode(value, 0)
  if (root.type !== 'doc') throw new InvalidContentError('The root node must have the type "doc"')
  return root.content ?? []
}

function toDelta(texts: NodeJson[]) {
  return texts.map((node) => {
    const attributes: Record<string, unknown> = {}
    const names = (node.marks ?? []).map((mark) => mark.type)
    for (const mark of node.marks ?? []) {
      const repeated = names.filter((name) => name === mark.type).length > 1
      const suffix = repeated ? `--${createHash('sha256').update(JSON.stringify(mark)).digest('base64').slice(0, 8)}` : ''
      attributes[mark.type + suffix] = mark.attrs ?? {}
    }
    return { insert: node.text, attributes }
  })
}

function toShared(nodes: NodeJson[]): (Y.XmlElement | Y.XmlText)[] {
  const result: (Y.XmlElement | Y.XmlText)[] = []
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!
    if (node.type === 'text') {
      const start = i
      while (nodes[i + 1]?.type === 'text') i++
      const text = new Y.XmlText()
      text.applyDelta(toDelta(nodes.slice(start, i + 1)))
      result.push(text)
      continue
    }
    const element = new Y.XmlElement(node.type)
    for (const [key, value] of Object.entries(node.attrs ?? {})) {
      // Attributes may be any JSON value, although the Yjs types only mention strings.
      element.setAttribute(key, value as string)
    }
    if (node.content) element.insert(0, toShared(node.content))
    result.push(element)
  }
  return result
}

function fromShared(type: unknown): NodeJson[] {
  if (type instanceof Y.XmlText) {
    const delta = type.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[]
    return delta.flatMap(({ insert, attributes }) => {
      if (typeof insert !== 'string' || insert === '') return []
      const marks = Object.entries(attributes ?? {}).map(([name, value]): MarkJson => {
        const attrs = isObject(value) ? canonicalAttrs(value) : undefined
        const markType = HASHED_MARK.exec(name)?.[1] ?? name
        return attrs ? { type: markType, attrs } : { type: markType }
      })
      return [marks.length ? { type: 'text', text: insert, marks } : { type: 'text', text: insert }]
    })
  }
  if (type instanceof Y.XmlElement) {
    const node: NodeJson = { type: type.nodeName }
    const attrs = canonicalAttrs(type.getAttributes() as Record<string, unknown>)
    if (attrs) node.attrs = attrs
    const content = type.toArray().flatMap(fromShared)
    if (content.length) node.content = content
    return [node]
  }
  return []
}

export function readContent(document: Y.Doc): NodeJson {
  return { type: 'doc', content: document.getXmlFragment(CONTENT_FIELD).toArray().flatMap(fromShared) }
}

/**
 * Makes the document match `nodes`, leaving equal blocks at the start and end alone, so cursors
 * and history of the untouched parts survive.
 */
export function replaceContent(document: Y.Doc, nodes: NodeJson[]): void {
  const fragment = document.getXmlFragment(CONTENT_FIELD)
  const before = fragment.toArray().map((block) => JSON.stringify(fromShared(block)))
  // A top-level Y.XmlText holds a whole run of text nodes, so compare in the same units.
  const shared = groupBlocks(nodes)
  const after = shared.map((group) => JSON.stringify(group))

  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = 0
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end++
  }

  const removed = before.length - start - end
  if (removed > 0) fragment.delete(start, removed)
  const inserted = shared.slice(start, shared.length - end).flat()
  if (inserted.length) fragment.insert(start, toShared(inserted))
}

function groupBlocks(nodes: NodeJson[]): NodeJson[][] {
  const groups: NodeJson[][] = []
  for (const node of nodes) {
    const last = groups.at(-1)
    if (node.type === 'text' && last?.[0]?.type === 'text') last.push(node)
    else groups.push([node])
  }
  return groups
}

export function appendContent(document: Y.Doc, nodes: NodeJson[]): void {
  const fragment = document.getXmlFragment(CONTENT_FIELD)
  if (nodes.length) fragment.insert(fragment.length, toShared(nodes))
}

const INLINE = new Set(['text', 'hardBreak', 'image', 'mention', 'emoji'])

/** Plain text with one line per block. */
export function toPlainText(node: NodeJson): string {
  const lines: string[] = []
  let line = ''
  const visit = (current: NodeJson) => {
    if (current.type === 'text') line += current.text
    else if (current.type === 'hardBreak') line += '\n'
    else {
      current.content?.forEach(visit)
      if (!INLINE.has(current.type) && line) {
        lines.push(line)
        line = ''
      }
    }
  }
  visit(node)
  return lines.join('\n')
}
