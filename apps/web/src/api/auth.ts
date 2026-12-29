import { createStore } from '../lib/store'
import type { User } from './types'

const TOKEN_KEY = 'inkhive.token'

export interface AuthState {
  token: string | null
  user: User | null
  /** The server refused the token, as opposed to the person logging out. */
  expired: boolean
}

/** Reads who a token belongs to, so that the app also starts without the server. Not a check. */
export const userFromToken = (token: string): User | null => {
  try {
    const payload = token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')
    const bytes = Uint8Array.from(atob(payload), char => char.charCodeAt(0))
    const { sub, name } = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>
    if (typeof sub !== 'string') return null
    return { id: sub, name: typeof name === 'string' && name ? name : sub }
  } catch {
    return null
  }
}

/** Takes the token out of `#token=…`, leaving every other part of the address alone. */
export const tokenFromHash = (hash: string): { token: string; rest: string } | null => {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const token = params.get('token')
  if (!token) return null
  params.delete('token')
  const rest = params.toString()
  return { token, rest: rest ? `#${rest}` : '' }
}

const stateFor = (token: string | null): AuthState => ({
  token,
  user: token ? userFromToken(token) : null,
  expired: false,
})

const initialToken = (): string | null => {
  const linked = tokenFromHash(window.location.hash)
  if (!linked) return localStorage.getItem(TOKEN_KEY)
  const { pathname, search } = window.location
  window.history.replaceState(null, '', pathname + search + linked.rest)
  localStorage.setItem(TOKEN_KEY, linked.token)
  return linked.token
}

export const createAuth = () => {
  const store = createStore<AuthState>(stateFor(initialToken()))
  // Logging in or out in one tab applies to all of them.
  window.addEventListener('storage', event => {
    if (event.key === TOKEN_KEY) store.set(stateFor(event.newValue))
  })
  window.addEventListener('hashchange', () => {
    if (tokenFromHash(window.location.hash)) store.set(stateFor(initialToken()))
  })
  return {
    get: store.get,
    subscribe: store.subscribe,
    logIn: (token: string, user: User) => {
      localStorage.setItem(TOKEN_KEY, token)
      store.set({ token, user, expired: false })
    },
    setUser: (user: User) => store.set(current => ({ ...current, user })),
    logOut: () => {
      localStorage.removeItem(TOKEN_KEY)
      store.set(stateFor(null))
    },
    expire: () => {
      localStorage.removeItem(TOKEN_KEY)
      store.set({ ...stateFor(null), expired: true })
    },
  }
}
