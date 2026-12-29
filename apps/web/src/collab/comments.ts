import * as Y from 'yjs'
import type { User } from '../api/types'

export const COMMENTS = 'comments'

export interface CommentMessage {
  id: string
  authorId: string
  authorName: string
  text: string
  createdAt: string
}

export interface CommentThread {
  id: string
  /** The text the thread was started on. Still readable after that text is deleted. */
  quote: string
  resolvedBy: string | null
  messages: CommentMessage[]
}

const threadsOf = (ydoc: Y.Doc) => ydoc.getMap<unknown>(COMMENTS)

const newMessage = (text: string, author: User) => {
  const message = new Y.Map<string>()
  message.set('id', crypto.randomUUID())
  message.set('authorId', author.id)
  message.set('authorName', author.name)
  message.set('text', text)
  message.set('createdAt', new Date().toISOString())
  return message
}

export const createThread = (ydoc: Y.Doc, quote: string, text: string, author: User): string => {
  const id = crypto.randomUUID()
  const thread = new Y.Map<unknown>()
  thread.set('quote', quote)
  thread.set('messages', Y.Array.from([newMessage(text, author)]))
  threadsOf(ydoc).set(id, thread)
  return id
}

const messagesOf = (ydoc: Y.Doc, threadId: string): Y.Array<Y.Map<string>> | null => {
  const thread = threadsOf(ydoc).get(threadId)
  const messages = thread instanceof Y.Map ? thread.get('messages') : null
  return messages instanceof Y.Array ? messages : null
}

export const addReply = (ydoc: Y.Doc, threadId: string, text: string, author: User) => {
  messagesOf(ydoc, threadId)?.push([newMessage(text, author)])
}

export const setResolved = (ydoc: Y.Doc, threadId: string, resolvedBy: string | null) => {
  const thread = threadsOf(ydoc).get(threadId)
  if (!(thread instanceof Y.Map)) return
  if (resolvedBy === null) thread.delete('resolvedBy')
  else thread.set('resolvedBy', resolvedBy)
}

export const deleteThread = (ydoc: Y.Doc, threadId: string) => {
  threadsOf(ydoc).delete(threadId)
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

// Other clients write this map too, so nothing about its shape is taken for granted.
const readMessage = (value: unknown): CommentMessage[] => {
  if (!(value instanceof Y.Map)) return []
  return [
    {
      id: text(value.get('id')),
      authorId: text(value.get('authorId')),
      authorName: text(value.get('authorName')) || 'Someone',
      text: text(value.get('text')),
      createdAt: text(value.get('createdAt')),
    },
  ]
}

/** All readable threads, oldest first. */
export const readThreads = (ydoc: Y.Doc): CommentThread[] => {
  const threads: CommentThread[] = []
  for (const [id, thread] of threadsOf(ydoc)) {
    if (!(thread instanceof Y.Map)) continue
    const messages = thread.get('messages')
    if (!(messages instanceof Y.Array)) continue
    const readable = messages.toArray().flatMap(readMessage)
    if (readable.length === 0) continue
    threads.push({
      id,
      quote: text(thread.get('quote')),
      resolvedBy: text(thread.get('resolvedBy')) || null,
      messages: readable,
    })
  }
  return threads.sort((a, b) => a.messages[0]!.createdAt.localeCompare(b.messages[0]!.createdAt))
}

/** Open threads in the order of the text they are attached to, then the ones whose text is gone. */
export const sortThreads = (threads: CommentThread[], orderInText: string[]) => {
  const position = new Map(orderInText.map((id, index) => [id, index]))
  const rank = (thread: CommentThread) => position.get(thread.id) ?? Number.POSITIVE_INFINITY
  return {
    open: threads
      .filter(thread => !thread.resolvedBy)
      .sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b))),
    resolved: threads.filter(thread => thread.resolvedBy),
  }
}
