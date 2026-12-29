import { setImmediate as nextTurn } from 'node:timers/promises'
import type { ScannedPassage } from '../storage/storage.ts'

/** Two ids, the smaller one first. */
export type Pair = [number, number]

export interface RelatedPassages {
  /** Closest first. */
  pairs: Pair[]
  /** How many passages were considered, and how many the person may open. */
  compared: number
  total: number
}

/** How many partners each passage gets. In its own document one is enough: neighbours there are always similar. */
const PARTNERS_ELSEWHERE = 4
const PARTNERS_IN_DOCUMENT = 1
/** Comparing takes about a microsecond, so this many passages at a time hold up a question only briefly. */
const ROWS_PER_TURN = 10

interface Candidate {
  index: number
  score: number
}

/**
 * Pairs of passages that are about the same thing, by words and by meaning, closest first. Passages
 * of different documents and of the same one are listed separately, because the second kind would
 * otherwise crowd out the first.
 */
export async function relatedPairs(passages: ScannedPassage[]): Promise<{ elsewhere: Pair[]; inDocument: Pair[] }> {
  const wordsOf = passages.map((passage) => new Set(passage.words.split(' ').filter(Boolean)))
  const frequency = new Map<string, number>()
  for (const words of wordsOf) for (const word of words) frequency.set(word, (frequency.get(word) ?? 0) + 1)
  // Squared, because each of two passages contributes it once.
  const weight = (word: string) => Math.log(1 + passages.length / frequency.get(word)!) ** 2
  const wordLengths = wordsOf.map((words) => Math.sqrt([...words].reduce((sum, word) => sum + weight(word), 0)))
  const vectors = passages.map(({ vector }) => (vector ? new Int8Array(vector.buffer, vector.byteOffset, vector.byteLength) : null))
  const vectorLengths = vectors.map((vector) => (vector ? Math.sqrt(dot(vector, vector)) : 0))

  const containing = new Map<string, number[]>()
  const elsewhere = passages.map((): Candidate[] => [])
  const inDocument = passages.map((): Candidate[] => [])
  const shared = new Float64Array(passages.length)

  for (let row = 0; row < passages.length; row++) {
    if (row % ROWS_PER_TURN === 0) await nextTurn()
    shared.fill(0, 0, row)
    for (const word of wordsOf[row]!) {
      const others = containing.get(word)
      if (!others) {
        containing.set(word, [row])
        continue
      }
      const value = weight(word)
      for (const other of others) shared[other]! += value
      others.push(row)
    }
    const vector = vectors[row]
    for (let other = 0; other < row; other++) {
      let score = shared[other]! / (wordLengths[row]! * wordLengths[other]! || 1)
      const otherVector = vectors[other]
      if (vector && otherVector && vector.length === otherVector.length) {
        score += dot(vector, otherVector) / (vectorLengths[row]! * vectorLengths[other]! || 1)
      }
      if (score <= 0) continue
      const sameDocument = passages[row]!.documentId === passages[other]!.documentId
      const [lists, limit] = sameDocument ? [inDocument, PARTNERS_IN_DOCUMENT] : [elsewhere, PARTNERS_ELSEWHERE]
      keepBest(lists[row]!, { index: other, score }, limit)
      keepBest(lists[other]!, { index: row, score }, limit)
    }
  }
  const ids = passages.map((passage) => passage.id)
  return { elsewhere: pairsOf(elsewhere, ids), inDocument: pairsOf(inDocument, ids) }
}

function dot(a: Int8Array, b: Int8Array): number {
  const { length } = a
  let sum = 0
  // Whole numbers of 32 bits take half the time, and even 100,000 dimensions fit into them.
  for (let index = 0; index < length; index++) sum = (sum + Math.imul(a[index]!, b[index]!)) | 0
  return sum
}

function keepBest(best: Candidate[], candidate: Candidate, limit: number): void {
  if (best.length === limit && best[limit - 1]!.score >= candidate.score) return
  const position = best.findIndex((other) => other.score < candidate.score)
  best.splice(position === -1 ? best.length : position, 0, candidate)
  if (best.length > limit) best.pop()
}

function pairsOf(partners: Candidate[][], ids: number[]): Pair[] {
  const pairs = new Map<string, { pair: Pair; score: number }>()
  partners.forEach((list, row) => {
    for (const { index, score } of list) {
      const pair: Pair = [Math.min(ids[row]!, ids[index]!), Math.max(ids[row]!, ids[index]!)]
      pairs.set(pair.join(), { pair, score })
    }
  })
  return [...pairs.values()].sort((a, b) => b.score - a.score || a.pair[0] - b.pair[0] || a.pair[1] - b.pair[1]).map(({ pair }) => pair)
}
