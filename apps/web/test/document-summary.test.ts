import { describe, expect, it } from 'vitest'
import { countWords, summarizeDocument } from '../src/editor/document-summary'
import { contentSchema } from '../src/editor/extensions/content'

const paragraph = (text: string, threadId?: string) => ({
  type: 'paragraph',
  content: [
    { type: 'text', text, marks: threadId ? [{ type: 'comment', attrs: { threadId } }] : [] },
  ],
})

describe('document summary', () => {
  it('counts words the way people do', () => {
    expect(countWords("Don't count — well-known 3.5% marks")).toBe(6)
    expect(countWords('你好 world')).toBe(3)
    expect(countWords(' … ')).toBe(0)
  })

  it('collects headings with positions, counts and comment order', () => {
    const doc = contentSchema.nodeFromJSON({
      type: 'doc',
      content: [
        paragraph('One two', 'b'),
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
        { type: 'heading', attrs: { level: 2 } },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [paragraph('three', 'a'), paragraph('four', 'b')] },
          ],
        },
      ],
    })
    const summary = summarizeDocument(doc)
    expect(summary.headings).toEqual([{ level: 2, text: 'Title', pos: 9 }])
    expect(summary.words).toBe(5)
    expect(summary.characters).toBe(21)
    expect(summary.threadIds).toEqual(['b', 'a'])
    expect(doc.nodeAt(9)?.textContent).toBe('Title')
  })
})
