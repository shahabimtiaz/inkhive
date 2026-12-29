import { setImmediate as nextTurn } from 'node:timers/promises'
import type { ScannedPassage } from '../storage/storage.ts'
import type { Ranking } from './ranking.ts'

/** Which passages to go through. */
export interface Scope {
  /** The documents the person may open. Undefined means all. */
  patterns?: string[]
  vectors: boolean
}

type Read = (options: Scope & { after: number; limit: number }) => Promise<ScannedPassage[]>

interface Scan {
  rankings: Ranking[]
  started: boolean
  finished: Promise<void>
}

const STEP = 1000

/**
 * Goes through the passages for a question. Reading them takes longer than ranking them, so questions
 * about the same documents that wait at the same time are ranked while reading only once.
 */
export class SharedScans {
  readonly #read: Read
  /** The latest scan of each scope. */
  readonly #scans = new Map<string, Scan>()

  constructor(read: Read) {
    this.#read = read
  }

  /** Resolves when `ranking` has seen every passage. */
  rank(ranking: Ranking, scope: Scope): Promise<void> {
    const key = JSON.stringify([scope.vectors, scope.patterns ?? null])
    const latest = this.#scans.get(key)
    // One that has started may already be past something written before this question was asked.
    if (latest && !latest.started) {
      latest.rankings.push(ranking)
      return latest.finished
    }
    const scan: Scan = { rankings: [ranking], started: false, finished: Promise.resolve() }
    scan.finished = this.#run(scan, scope, latest?.finished).finally(() => {
      if (this.#scans.get(key) === scan) this.#scans.delete(key)
    })
    this.#scans.set(key, scan)
    return scan.finished
  }

  async #run(scan: Scan, scope: Scope, previous?: Promise<void>): Promise<void> {
    // Those who wait for the previous one are told if it fails. This one can still succeed.
    await previous?.catch(() => {})
    scan.started = true
    for (let after = 0; ; ) {
      const passages = await this.#read({ ...scope, after, limit: STEP })
      for (const ranking of scan.rankings) {
        for (const passage of passages) ranking.add(passage)
      }
      if (passages.length < STEP) return
      after = passages.at(-1)!.id
      // Lets this thread answer that it is alive, and other questions go on.
      await nextTurn()
    }
  }
}
