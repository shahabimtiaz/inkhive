import { describe, expect, it } from 'vitest'
import { documentPath, parseRoute } from '../src/lib/router'

describe('router', () => {
  it('knows the home page and documents', () => {
    expect(parseRoute('/')).toEqual({ name: 'home' })
    expect(parseRoute('/d/abc')).toEqual({ name: 'document', id: 'abc' })
    expect(parseRoute('/d/abc/')).toEqual({ name: 'document', id: 'abc' })
  })

  it('round-trips ids with reserved characters', () => {
    for (const id of ['team a/plan #1', '100%', 'ünï?x=1']) {
      expect(parseRoute(documentPath(id))).toEqual({ name: 'document', id })
    }
  })

  it.each(['/d/', '/d', '/d/a/b', '/other', '/d/%E0%A4%A'])('does not know %s', path => {
    expect(parseRoute(path)).toEqual({ name: 'unknown' })
  })
})
