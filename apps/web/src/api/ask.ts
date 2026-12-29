import { createStore } from '../lib/store'
import { type Api, errorMessage } from './client'
import type { Answer } from './types'

export interface AskState {
  /** The server only answers questions when an administrator has set it up. */
  isEnabled: boolean
  isOpen: boolean
  /** What is in the question field, which may already be the next question. */
  draft: string
  /** The question that the status and the answer belong to. */
  asked: string
  status: 'idle' | 'loading' | 'ready' | 'error'
  answer: Answer | null
  error: string | null
}

const INITIAL: AskState = {
  isEnabled: false,
  isOpen: false,
  draft: '',
  asked: '',
  status: 'idle',
  answer: null,
  error: null,
}

/** One question and its answer. Kept outside React, so that both survive opening a source. */
export const createAsk = (api: Pick<Api, 'ask' | 'config'>) => {
  const store = createStore(INITIAL)
  let aborter = new AbortController()

  const patch = (change: Partial<AskState>) => store.set(current => ({ ...current, ...change }))

  return {
    get: store.get,
    subscribe: store.subscribe,
    /** Without an answer from the server, what was known before still counts. */
    checkEnabled: () =>
      api.config().then(
        ({ askEnabled }) => patch({ isEnabled: askEnabled === true }),
        () => undefined,
      ),
    open: () => patch({ isOpen: true }),
    close: () => patch({ isOpen: false }),
    write: (draft: string) => patch({ draft }),
    /** Only the answer to the latest question counts. */
    ask: async (question: string) => {
      const asked = question.trim()
      if (!asked) return
      aborter.abort()
      aborter = new AbortController()
      const { signal } = aborter
      patch({ asked, status: 'loading', answer: null, error: null })
      try {
        const answer = await api.ask(asked, signal)
        if (!signal.aborted) patch({ status: 'ready', answer })
      } catch (error) {
        if (!signal.aborted) patch({ status: 'error', error: errorMessage(error) })
      }
    },
    /** The server stops working on the answer too. */
    cancel: () => {
      aborter.abort()
      patch({ status: 'idle' })
    },
    reset: () => {
      aborter.abort()
      store.set(current => ({ ...INITIAL, isEnabled: current.isEnabled }))
    },
  }
}
