import { describe, expect, it } from 'vitest'
import { ApiError } from '../src/api/client'
import { createContradictions } from '../src/api/contradictions'
import type { Contradiction, RelatedPassages } from '../src/api/types'

type Pair = [number, number]

const contradiction = (one: string, other: string): Contradiction => {
  const side = (quote: string) => ({ documentId: quote[0]!, title: 'T', section: '', quote })
  return { text: `${one} or ${other}`, quotes: [side(one), side(other)] }
}
const related = (pairs: Pair[], rest: Partial<RelatedPassages> = {}): RelatedPassages => ({
  pairs,
  compared: 5,
  total: 5,
  upToDate: true,
  ...rest,
})

const setup = (answer: RelatedPassages) => {
  const checks: {
    pair: Pair
    signal: AbortSignal
    find: (...found: Contradiction[]) => Promise<void>
    fail: (error: unknown) => Promise<void>
  }[] = []
  let searches = 0
  const store = createContradictions({
    relatedPassages: async () => {
      searches++
      return answer
    },
    checkPassages: (pair, signal) =>
      new Promise((resolve, reject) => {
        checks.push({
          pair,
          signal: signal!,
          find: (...found) => (resolve(found), settle()),
          fail: error => (reject(error), settle()),
        })
      }),
  })
  return { store, checks, searches: () => searches }
}
const settle = () => new Promise<void>(resolve => setTimeout(resolve))

describe('looking for contradictions', () => {
  it('goes through all pairs, two at a time, and shows what it finds at once', async () => {
    const { store, checks } = setup(related([[1, 2], [3, 4], [5, 6]]))
    store.open()
    await settle()
    expect(checks.map(check => check.pair)).toEqual([[1, 2], [3, 4]])
    await checks[0]!.find(contradiction('a', 'b'))
    expect(store.get()).toMatchObject({ status: 'loading', done: 1, total: 3 })
    expect(store.get().found).toHaveLength(1)
    await checks[1]!.find()
    await checks[2]!.find()
    expect(store.get()).toMatchObject({ status: 'ready', done: 3, total: 3, upToDate: true })
    // Opened again, the results are still there.
    store.close()
    store.open()
    await settle()
    expect(checks).toHaveLength(3)
  })

  it('is done at once when there is nothing to compare', async () => {
    const { store } = setup(related([]))
    await store.start()
    expect(store.get()).toMatchObject({ status: 'ready', total: 0, found: [] })
  })

  it('lists the same two sentences only once', async () => {
    const { store, checks } = setup(related([[1, 2], [2, 3]]))
    void store.start()
    await settle()
    await checks[0]!.find(contradiction('a', 'b'), contradiction('a', 'c'))
    await checks[1]!.find(contradiction('b', 'a'))
    expect(store.get().found).toHaveLength(2)
  })

  it('keeps what it found when it fails, and goes on with the rest', async () => {
    const { store, checks, searches } = setup(related([[1, 2], [3, 4], [5, 6]]))
    void store.start()
    await settle()
    await checks[0]!.find(contradiction('a', 'b'))
    await checks[1]!.fail(new ApiError(503, 'unavailable', 'The model is busy.'))
    expect(store.get()).toMatchObject({ status: 'error', error: 'The model is busy.', done: 1 })
    // The other one is stopped too, and its late answer does not count twice.
    expect(checks[2]!.signal.aborted).toBe(true)
    await checks[2]!.find(contradiction('x', 'y'))
    expect(store.get()).toMatchObject({ status: 'error', done: 1 })

    void store.resume()
    await settle()
    expect(checks.slice(3).map(check => check.pair)).toEqual([[3, 4], [5, 6]])
    await checks[3]!.find()
    await checks[4]!.find(contradiction('c', 'd'))
    expect(store.get()).toMatchObject({ status: 'ready', error: null, done: 3 })
    expect(store.get().found).toHaveLength(2)
    expect(searches()).toBe(1)
  })

  it('goes on without a passage that is gone, and says so', async () => {
    const { store, checks } = setup(related([[1, 2]]))
    void store.start()
    await settle()
    await checks[0]!.fail(new ApiError(404, 'not_found', 'Passage not found'))
    expect(store.get()).toMatchObject({ status: 'ready', done: 1, upToDate: false })
  })

  it('says when not everything was considered', async () => {
    const { store } = setup(related([], { compared: 2000, total: 9000, upToDate: false }))
    await store.start()
    expect(store.get()).toMatchObject({ isComplete: false, upToDate: false })
  })

  it('can be stopped and continued', async () => {
    const { store, checks } = setup(related([[1, 2], [3, 4]]))
    void store.start()
    await settle()
    await checks[0]!.find()
    store.cancel()
    expect(checks[1]!.signal.aborted).toBe(true)
    await checks[1]!.fail(new DOMException('Aborted', 'AbortError'))
    expect(store.get()).toMatchObject({ status: 'stopped', done: 1, error: null })
    void store.resume()
    await settle()
    expect(checks[2]!.pair).toEqual([3, 4])
    await checks[2]!.find()
    expect(store.get().status).toBe('ready')
  })

  it('leaves nothing behind for the next person', async () => {
    const { store, checks } = setup(related([[1, 2]]))
    store.open()
    await settle()
    store.reset()
    await checks[0]!.find(contradiction('secret', 'other'))
    expect(store.get()).toMatchObject({ isOpen: false, status: 'idle', done: 0, total: null, found: [] })
  })
})
