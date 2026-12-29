import { createAsk } from './api/ask'
import { createAuth } from './api/auth'
import { createApi } from './api/client'
import { createContradictions } from './api/contradictions'
import { createDocumentList } from './api/document-list'

export const auth = createAuth()
export const api = createApi({
  getToken: () => auth.get().token,
  onUnauthorized: auth.expire,
})
export const documentList = createDocumentList(api)
export const ask = createAsk(api)
export const contradictions = createContradictions(api)

// Both quote documents that the next person on this device may not be allowed to read.
let userId = auth.get().user?.id
auth.subscribe(() => {
  const next = auth.get().user?.id
  if (next !== userId) {
    ask.reset()
    contradictions.reset()
  }
  userId = next
})