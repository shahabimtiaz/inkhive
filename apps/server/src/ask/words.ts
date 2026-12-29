const MAX_TERMS = 16
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

/** Lower case and without accents, so that "Café" is found by "cafe". Also splits languages written without spaces. */
function* wordsOf(text: string): Generator<string> {
  const plain = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  for (const { segment, isWordLike } of segmenter.segment(plain)) {
    if (isWordLike) yield segment
  }
}

/** The form in which a text is stored for searching: every word has a space on both sides. */
export function searchableWords(text: string): string {
  let words = ''
  for (const word of wordsOf(text)) words += ` ${word}`
  return `${words} `
}

/**
 * What to look for in searchable words. The end of a longer word is left out, so that "invoices" also
 * finds "invoice". A short one has to match as a whole, or "be" would find "behind".
 */
export function searchTerms(question: string): string[] {
  const terms = new Set<string>()
  for (const word of wordsOf(question)) {
    // Other scripts say more with fewer characters: a single Chinese one can be a word.
    const isLatin = /^[a-z]/.test(word)
    if (isLatin && word.length === 1) continue
    if (isLatin && word.length < 4) terms.add(` ${word} `)
    else terms.add(` ${word.slice(0, word.length - (word.length > 5 ? 2 : word.length > 4 ? 1 : 0))}`)
  }
  return [...terms].slice(0, MAX_TERMS)
}

/**
 * Returns a function that tells which terms are in searchable words, one bit for each. It goes through
 * the words once for all terms together, which is what most of the time of a search is spent on.
 */
export function termMatcher(terms: string[]): (words: string) => number {
  if (terms.length === 0) return () => 0
  // Of two terms that begin the same, the longer one has to be tried first. It implies the shorter one.
  const longestFirst = [...terms].sort((a, b) => b.length - a.length)
  const bits = new Map(
    longestFirst.map((found) => [
      found.trimEnd(),
      terms.reduce((sum, term, index) => (found.startsWith(term) ? sum | (1 << index) : sum), 0),
    ]),
  )
  const patterns = longestFirst.map((term) => {
    const text = term.trim().replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')
    return term.endsWith(' ') ? `${text}(?= )` : text
  })
  const anyTerm = new RegExp(` (?:${patterns.join('|')})`, 'g')
  return (words) => {
    let found = 0
    anyTerm.lastIndex = 0
    for (let match = anyTerm.exec(words); match; match = anyTerm.exec(words)) found |= bits.get(match[0])!
    return found
  }
}

/**
 * Finds quotes in `text`, looking only at letters and digits: models like to change quotation marks,
 * line breaks and capitals. Returns each quote as it is really written, or null when it is not there.
 */
export function findQuotes(text: string, quotes: string[]): (string | null)[] {
  const { letters, positions } = lettersOf(text)
  return quotes.map((quote) => {
    const wanted = lettersOf(quote).letters
    // Fewer letters are found in any text and prove nothing.
    if (wanted.length < 4) return null
    const start = letters.indexOf(wanted)
    if (start === -1) return null
    const last = positions[start + wanted.length - 1]!
    return text.slice(positions[start], last + String.fromCodePoint(text.codePointAt(last)!).length)
  })
}

function lettersOf(text: string): { letters: string; positions: number[] } {
  let letters = ''
  const positions: number[] = []
  for (const match of text.matchAll(/[\p{L}\p{N}]/gu)) {
    const letter = match[0].toLowerCase()
    letters += letter
    for (let index = 0; index < letter.length; index++) positions.push(match.index)
  }
  return { letters, positions }
}
