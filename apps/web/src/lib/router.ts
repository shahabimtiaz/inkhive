import { createStore, useStore } from './store'

export type Route = { name: 'home' } | { name: 'document'; id: string } | { name: 'unknown' }

export const parseRoute = (pathname: string): Route => {
  if (pathname === '/' || pathname === '') return { name: 'home' }
  const match = /^\/d\/([^/]+)\/?$/.exec(pathname)
  if (!match?.[1]) return { name: 'unknown' }
  try {
    return { name: 'document', id: decodeURIComponent(match[1]) }
  } catch {
    return { name: 'unknown' }
  }
}

export const documentPath = (id: string) => `/d/${encodeURIComponent(id)}`

const pathname = createStore(typeof window === 'undefined' ? '/' : window.location.pathname)
let route = { path: pathname.get(), value: parseRoute(pathname.get()) }

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => pathname.set(window.location.pathname))
}

export const navigate = (path: string, { replace = false } = {}) => {
  if (path === window.location.pathname) return
  window.history[replace ? 'replaceState' : 'pushState'](null, '', path)
  pathname.set(path)
}

export const useRoute = (): Route => {
  const path = useStore(pathname)
  if (route.path !== path) route = { path, value: parseRoute(path) }
  return route.value
}
