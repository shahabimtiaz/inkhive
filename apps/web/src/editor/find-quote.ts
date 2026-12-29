import type { Range } from '@tiptap/core'
import type { Node } from '@tiptap/pm/model'

const LETTER = /[\p{L}\p{N}]/gu

/**
 * Finds a quote in the document. Compares only letters and digits, as the server does when it checks
 * a quote, so it does not matter how the text is formatted or divided into blocks.
 */
export const findQuote = (doc: Node, quote: string): Range | null => {
  const wanted = (quote.match(LETTER) ?? []).map(letter => letter.toLowerCase()).join('')
  if (!wanted) return null
  let letters = ''
  // One entry per code unit in `letters`: where its letter starts and ends in the document.
  const starts: number[] = []
  const ends: number[] = []
  doc.descendants((node, pos) => {
    if (!node.isText) return
    for (const match of node.text!.matchAll(LETTER)) {
      const letter = match[0].toLowerCase()
      letters += letter
      for (let unit = 0; unit < letter.length; unit += 1) {
        starts.push(pos + match.index)
        ends.push(pos + match.index + match[0].length)
      }
    }
  })
  const start = letters.indexOf(wanted)
  if (start === -1) return null
  return { from: starts[start]!, to: ends[start + wanted.length - 1]! }
}
