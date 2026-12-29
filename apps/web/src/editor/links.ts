const PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

/** Whether a link target is a web or mail address. Everything else, `javascript:` above all, is refused. */
export const isSafeLink = (href: string): boolean => {
  try {
    return PROTOCOLS.has(new URL(href).protocol)
  } catch {
    return false
  }
}

/** Turns what somebody typed into a link target, or null when it is not one. */
export const normalizeLink = (input: string): string | null => {
  const value = input.trim()
  if (!value || /\s/.test(value)) return null
  if (/^[^\s@/:]+@[^\s@/]+\.[^\s@/]+$/.test(value)) return `mailto:${value}`
  // `example.com:8080` parses as a URL with the scheme `example.com:`, so look for `//` as well.
  const hasScheme = /^[a-z][a-z\d+-]*:/i.test(value) && !/^[^/]+:\d/.test(value)
  const href = hasScheme ? value : `https://${value}`
  return isSafeLink(href) ? href : null
}

const VIDEO_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtube-nocookie.com',
  'youtube-nocookie.com',
])

export const youtubeVideoId = (input: string | null | undefined): string | null => {
  let url: URL
  try {
    url = new URL(input ?? '')
  } catch {
    return null
  }
  if (!VIDEO_HOSTS.has(url.hostname)) return null
  const id =
    url.hostname === 'youtu.be'
      ? url.pathname.slice(1)
      : (url.searchParams.get('v') ?? /^\/(?:embed|shorts|live|v)\/([^/]+)/.exec(url.pathname)?.[1])
  return id && /^[\w-]{6,20}$/.test(id) ? id : null
}

/** Images load only from this server or from data the page already holds. */
export const isLocalImage = (src: string, origin: string): boolean => {
  if (src.startsWith('data:image/') || src.startsWith('blob:')) return true
  try {
    return new URL(src, origin).origin === origin
  } catch {
    return false
  }
}
