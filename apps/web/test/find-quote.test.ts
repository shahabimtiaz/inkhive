import { describe, expect, it } from 'vitest'
import { contentSchema } from '../src/editor/extensions/content'
import { findQuote } from '../src/editor/find-quote'

const text = (value: string, ...marks: string[]) => ({
  type: 'text',
  text: value,
  marks: marks.map(type => ({ type })),
})
const paragraph = (...content: object[]) => ({ type: 'paragraph', content })
const documentOf = (...content: object[]) => contentSchema.nodeFromJSON({ type: 'doc', content })

/** The found text, with a line break between blocks. */
const found = (doc: ReturnType<typeof documentOf>, quote: string) => {
  const range = findQuote(doc, quote)
  return range && doc.textBetween(range.from, range.to, '\n')
}

describe('finding a quote', () => {
  const doc = documentOf(
    { type: 'heading', attrs: { level: 1 }, content: [text('Prices')] },
    paragraph(text('A ticket '), text('costs', 'bold'), text(' “12 euros” – for adults.')),
    {
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [paragraph(text('Dogs are free.'))] },
        { type: 'listItem', content: [paragraph(text('Cats 😀 stay home.'))] },
      ],
    },
  )

  it('looks past formatting and punctuation', () => {
    expect(found(doc, 'a ticket costs "12 euros" - for adults')).toBe(
      'A ticket costs “12 euros” – for adults',
    )
    expect(found(doc, 'cats stay home')).toBe('Cats 😀 stay home')
  })

  it('goes across blocks', () => {
    expect(found(doc, 'Dogs are free.\nCats 😀 stay home')).toBe('Dogs are free.\nCats 😀 stay home')
  })

  it('finds nothing that is not there', () => {
    expect(findQuote(doc, 'Birds are free')).toBeNull()
    expect(findQuote(doc, '“…”')).toBeNull()
    expect(findQuote(documentOf(paragraph()), 'Dogs')).toBeNull()
  })

  it('keeps the place when a letter gets longer in lower case, or takes two code units', () => {
    const special = documentOf(paragraph(text('İİ 𝐀𝐁 then the end')))
    expect(found(special, 'the end')).toBe('the end')
    expect(found(special, 'İ 𝐀𝐁')).toBe('İ 𝐀𝐁')
  })
})
