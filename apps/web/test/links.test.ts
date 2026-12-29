import { describe, expect, it } from 'vitest'
import { isLocalImage, isSafeLink, normalizeLink, youtubeVideoId } from '../src/editor/links'

describe('links', () => {
  it.each([
    ['example.com', 'https://example.com'],
    ['localhost:8080/a', 'https://localhost:8080/a'],
    [' http://example.com/a?b=1 ', 'http://example.com/a?b=1'],
    ['ada@example.com', 'mailto:ada@example.com'],
    ['mailto:ada@example.com', 'mailto:ada@example.com'],
  ])('turns %j into %j', (input, href) => {
    expect(normalizeLink(input)).toBe(href)
  })

  it.each(['', 'two words', 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com'])(
    'refuses %j',
    input => {
      expect(normalizeLink(input)).toBeNull()
      expect(isSafeLink(input)).toBe(false)
    },
  )

  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=x', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://example.com/embed/dQw4w9WgXcQ', null],
    ['https://www.youtube.com/watch?v="><script>', null],
    ['nonsense', null],
    [null, null],
  ])('reads the video id of %j', (input, id) => {
    expect(youtubeVideoId(input)).toBe(id)
  })

  it('tells images on this server from images elsewhere', () => {
    const origin = 'https://notes.test'
    expect(isLocalImage('/api/files/1', origin)).toBe(true)
    expect(isLocalImage('https://notes.test/api/files/1', origin)).toBe(true)
    expect(isLocalImage('data:image/png;base64,AA', origin)).toBe(true)
    expect(isLocalImage('https://tracker.test/pixel.gif', origin)).toBe(false)
    expect(isLocalImage('//tracker.test/pixel.gif', origin)).toBe(false)
  })
})
