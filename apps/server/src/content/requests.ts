import { badRequest } from '../errors.ts'
import { isObject, type NodeJson, parseDocument } from './prosemirror.ts'

/**
 * Bodies with document content can be many megabytes, and parsing them would hold up the main thread.
 * They are passed on as bytes and parsed here, in the thread that needs the content.
 */

function parseBody(body: Uint8Array, allowed: string[]): Record<string, unknown> {
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder().decode(body))
  } catch {
    throw badRequest('The body is not valid JSON')
  }
  if (!isObject(value)) throw badRequest('The body must be an object')
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw badRequest(`Unknown field "${key}"`)
  return value
}

export interface CreateRequest {
  id?: string
  title?: string
  content?: NodeJson[]
}

export function parseCreateRequest(body: Uint8Array): CreateRequest {
  const { id, title, content } = parseBody(body, ['id', 'title', 'content'])
  if (id !== undefined && typeof id !== 'string') throw badRequest('"id" must be a string')
  if (title !== undefined && (typeof title !== 'string' || title.length > 300)) {
    throw badRequest('"title" must be a string of at most 300 characters')
  }
  return { id, title, ...(content !== undefined && { content: parseDocument(content) }) }
}

export function parseContentRequest(body: Uint8Array): { nodes: NodeJson[]; mode: 'replace' | 'append' } {
  const { content, mode = 'replace' } = parseBody(body, ['content', 'mode'])
  if (content === undefined) throw badRequest('"content" is missing')
  if (mode !== 'replace' && mode !== 'append') throw badRequest('"mode" must be "replace" or "append"')
  return { nodes: parseDocument(content), mode }
}

/** The body of the answer to a request for content. */
export const encodeContent = (content: NodeJson | string): Uint8Array => new TextEncoder().encode(JSON.stringify({ content }))

/** Reads what `encodeContent` wrote. It came from a stored document, so it is not checked again. */
export const decodeContent = (body: Uint8Array): NodeJson[] =>
  (JSON.parse(new TextDecoder().decode(body)) as { content: NodeJson }).content.content ?? []
