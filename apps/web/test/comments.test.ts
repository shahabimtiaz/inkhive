import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  addReply,
  COMMENTS,
  createThread,
  deleteThread,
  readThreads,
  setResolved,
  sortThreads,
} from '../src/collab/comments'

const ada = { id: 'u1', name: 'Ada' }
const bo = { id: 'u2', name: 'Bo' }

const sync = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)))
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)))
}

describe('comment threads', () => {
  it('creates, answers, resolves, reopens and deletes a thread', () => {
    const ydoc = new Y.Doc()
    const id = createThread(ydoc, 'the quote', 'First', ada)
    addReply(ydoc, id, 'Second', bo)
    expect(readThreads(ydoc)).toMatchObject([
      {
        id,
        quote: 'the quote',
        resolvedBy: null,
        messages: [
          { authorName: 'Ada', text: 'First' },
          { authorName: 'Bo', text: 'Second' },
        ],
      },
    ])
    setResolved(ydoc, id, 'Bo')
    expect(readThreads(ydoc)[0]!.resolvedBy).toBe('Bo')
    setResolved(ydoc, id, null)
    expect(readThreads(ydoc)[0]!.resolvedBy).toBeNull()
    deleteThread(ydoc, id)
    expect(readThreads(ydoc)).toEqual([])
  })

  it('keeps replies that two people write at the same time', () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    const id = createThread(a, '', 'First', ada)
    sync(a, b)
    addReply(a, id, 'from Ada', ada)
    addReply(b, id, 'from Bo', bo)
    sync(a, b)
    const texts = readThreads(a)[0]!.messages.map(message => message.text)
    expect(texts).toHaveLength(3)
    expect(texts).toEqual(expect.arrayContaining(['First', 'from Ada', 'from Bo']))
    expect(readThreads(b)).toEqual(readThreads(a))
  })

  it('ignores a reply to a deleted thread', () => {
    const ydoc = new Y.Doc()
    addReply(ydoc, 'gone', 'hello', ada)
    setResolved(ydoc, 'gone', 'Ada')
    expect(readThreads(ydoc)).toEqual([])
  })

  it('skips entries that are not threads', () => {
    const ydoc = new Y.Doc()
    const map = ydoc.getMap(COMMENTS)
    map.set('text', 'nonsense')
    map.set('empty', new Y.Map())
    const odd = new Y.Map<unknown>()
    odd.set('messages', Y.Array.from([1, new Y.Map()]))
    map.set('odd', odd)
    expect(readThreads(ydoc)).toMatchObject([
      { id: 'odd', quote: '', messages: [{ authorName: 'Someone', text: '' }] },
    ])
  })

  it('orders open threads by their place in the text, detached ones last', () => {
    const ydoc = new Y.Doc()
    const [first, second, detached, done] = ['1', '2', '3', '4'].map(text =>
      createThread(ydoc, '', text, ada),
    ) as [string, string, string, string]
    setResolved(ydoc, done, 'Ada')
    const { open, resolved } = sortThreads(readThreads(ydoc), [second, done, first])
    expect(open.map(thread => thread.id)).toEqual([second, first, detached])
    expect(resolved.map(thread => thread.id)).toEqual([done])
  })
})
