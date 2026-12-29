import { createStore } from '../lib/store'

export interface PassageTarget {
  documentId: string
  quote: string
}

/** The passage to show as soon as its document is open. Null once it was shown. */
export const passageTarget = createStore<PassageTarget | null>(null)
