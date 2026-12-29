import type { ScannedPassage } from '../storage/storage.ts'
import { similarity } from './vectors.ts'
import { termMatcher } from './words.ts'

const CANDIDATES = 50
/** Passages that share little more than "the" and "is" with a question are noise. */
const MIN_WORD_SCORE = 0.3
/** Usual constant of reciprocal rank fusion: how little the first places stand out. */
const RANK_SOFTENING = 60

/** Ranks passages by words and by meaning, and then combines both, because each finds what the other one misses. */
export class Ranking {
  readonly #termsIn: (words: string) => number
  readonly #vector: Uint8Array | null
  readonly #passagesWithTerm: number[]
  /** Which terms a passage contains, one bit each. */
  readonly #matches = new Map<number, number>()
  #total = 0
  #closest: { id: number; score: number }[] = []

  constructor(terms: string[], vector: Uint8Array | null) {
    this.#termsIn = termMatcher(terms)
    this.#vector = vector
    this.#passagesWithTerm = terms.map(() => 0)
  }

  add({ id, words, vector }: ScannedPassage): void {
    this.#total++
    const match = this.#termsIn(words)
    if (match) {
      this.#matches.set(id, match)
      this.#passagesWithTerm.forEach((_, index) => {
        if (match & (1 << index)) this.#passagesWithTerm[index]!++
      })
    }

    if (!this.#vector || !vector) return
    this.#closest.push({ id, score: similarity(this.#vector, vector) })
    if (this.#closest.length >= CANDIDATES * 20) this.#closest = best(this.#closest)
  }

  /** Ids, best first. */
  best(): number[] {
    // A word that few passages contain says more than one that is everywhere.
    const weights = this.#passagesWithTerm.map((count) => Math.log(1 + (this.#total - count + 0.5) / (count + 0.5)))
    const byWords = best(
      [...this.#matches].map(([id, match]) => ({
        id,
        score: weights.reduce((sum, weight, index) => (match & (1 << index) ? sum + weight : sum), 0),
      })),
    )
    const least = (byWords[0]?.score ?? 0) * MIN_WORD_SCORE
    const lists = [byWords.filter((passage) => passage.score >= least), best(this.#closest)]

    const combined = new Map<number, number>()
    for (const list of lists) {
      list.forEach(({ id }, rank) => combined.set(id, (combined.get(id) ?? 0) + 1 / (RANK_SOFTENING + rank)))
    }
    return best([...combined].map(([id, score]) => ({ id, score }))).map((passage) => passage.id)
  }
}

const best = (passages: { id: number; score: number }[]) =>
  passages.sort((a, b) => b.score - a.score || a.id - b.id).slice(0, CANDIDATES)
