import { createStore } from '../lib/store'
import { type Api, ApiError, errorMessage } from './client'
import type { Contradiction } from './types'

export interface ContradictionsState {
  isOpen: boolean
  /** `stopped` means that somebody cancelled it. What was found until then stays. */
  status: 'idle' | 'loading' | 'ready' | 'stopped' | 'error'
  /** Pairs of passages that were compared, and how many there are. Null until that is known. */
  done: number
  total: number | null
  found: Contradiction[]
  /** False when some text is too new, or changed while it was compared. */
  upToDate: boolean
  /** False when there is so much text that only the newest was considered. */
  isComplete: boolean
  error: string | null
}

const INITIAL: ContradictionsState = {
  isOpen: false,
  status: 'idle',
  done: 0,
  total: null,
  found: [],
  upToDate: true,
  isComplete: true,
  error: null,
}

/** Comparisons at the same time. More would keep others who use the same model waiting. */
const AT_ONCE = 2

const sidesOf = ({ quotes }: Contradiction) =>
  quotes
    .map(({ documentId, quote }) => JSON.stringify([documentId, quote]))
    .sort()
    .join()

/** Goes through related passages pair by pair, so that results show up as they are found. */
export const createContradictions = (api: Pick<Api, 'relatedPassages' | 'checkPassages'>) => {
  const store = createStore(INITIAL)
  let aborter = new AbortController()
  /** Pairs that still have to be compared. Null until the server has named them. */
  let waiting: Set<[number, number]> | null = null

  const patch = (change: Partial<ContradictionsState>) =>
    store.set(current => ({ ...current, ...change }))

  const compare = async (pair: [number, number], signal: AbortSignal) => {
    let contradictions: Contradiction[] = []
    let isGone = false
    try {
      contradictions = await api.checkPassages(pair, signal)
    } catch (error) {
      // Edited or deleted a moment ago. That says nothing about the other pairs.
      if (!(error instanceof ApiError && error.status === 404)) throw error
      isGone = true
    }
    if (signal.aborted) return
    waiting?.delete(pair)
    store.set(current => {
      const known = new Set(current.found.map(sidesOf))
      return {
        ...current,
        done: current.done + 1,
        // Copies of a passage lead to the same two sentences again.
        found: [...current.found, ...contradictions.filter(found => !known.has(sidesOf(found)))],
        upToDate: current.upToDate && !isGone,
      }
    })
  }

  /** Does what is left, which is everything at first and the rest after a failure. */
  const run = async () => {
    aborter.abort()
    aborter = new AbortController()
    const { signal } = aborter
    patch({ status: 'loading', error: null })
    try {
      if (!waiting) {
        const { pairs, compared, total, upToDate } = await api.relatedPassages(signal)
        if (signal.aborted) return
        waiting = new Set(pairs)
        patch({ total: pairs.length, upToDate, isComplete: compared === total })
      }
      const queue = [...waiting]
      const work = async () => {
        for (let pair = queue.shift(); pair && !signal.aborted; pair = queue.shift()) {
          await compare(pair, signal)
        }
      }
      await Promise.all(Array.from({ length: AT_ONCE }, work))
      if (!signal.aborted) patch({ status: 'ready' })
    } catch (error) {
      if (signal.aborted) return
      aborter.abort()
      patch({ status: 'error', error: errorMessage(error) })
    }
  }

  const start = () => {
    waiting = null
    store.set(({ isOpen }) => ({ ...INITIAL, isOpen }))
    return run()
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    /** Starts by itself the first time. Later the results are still there. */
    open: () => {
      patch({ isOpen: true })
      if (store.get().status === 'idle') void start()
    },
    /** Comparing goes on in the background. */
    close: () => patch({ isOpen: false }),
    start,
    resume: run,
    cancel: () => {
      aborter.abort()
      patch({ status: 'stopped' })
    },
    reset: () => {
      aborter.abort()
      waiting = null
      store.set(() => INITIAL)
    },
  }
}
