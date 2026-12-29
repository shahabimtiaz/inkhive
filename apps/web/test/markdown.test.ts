import { describe, expect, it } from 'vitest'
import { parseMarkdown, toMarkdown } from '../src/editor/markdown'

describe('markdown', () => {
  it('round-trips the common blocks', () => {
    const source = [
      '# Title',
      'Some **bold** and *italic* with `code` and [a link](https://example.com).',
      '- one\n  - nested\n- two',
      '- [x] done\n- [ ] open',
      '> quoted',
      '```js\nlet a = 1\n```',
      '---',
    ].join('\n\n')
    expect(toMarkdown(parseMarkdown(source))).toBe(`${source}\n`)
  })

  it('splits paragraphs around images', () => {
    const { content } = parseMarkdown('before ![alt](/a.png) after')
    expect(content?.map(node => node.type)).toEqual(['paragraph', 'image', 'paragraph'])
    expect(parseMarkdown('![alt](/a.png)').content?.map(node => node.type)).toEqual(['image'])
  })

  it('accepts list items that hold only an image', () => {
    const [list] = parseMarkdown('- ![alt](/a.png)').content ?? []
    expect(list?.content?.[0]?.content?.map(node => node.type)).toEqual(['paragraph', 'image'])
  })

  it('drops links that could run scripts but keeps their text', () => {
    expect(JSON.stringify(parseMarkdown('[click](javascript:alert(1))'))).not.toContain('javascript')
    expect(toMarkdown(parseMarkdown('[click](javascript:alert(1))'))).toBe('click\n')
  })

  it('leaves comments out of the export', () => {
    const marks = [{ type: 'comment', attrs: { threadId: 'x' } }]
    const content = [{ type: 'paragraph', content: [{ type: 'text', text: 'noted', marks }] }]
    expect(toMarkdown({ type: 'doc', content })).toBe('noted\n')
  })

  it('turns an empty file into an empty document', () => {
    expect(parseMarkdown('')).toMatchObject({ type: 'doc', content: [{ type: 'paragraph' }] })
  })
})
