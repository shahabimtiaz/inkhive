import { describe, expect, it } from 'vitest'
import { tokenFromHash, userFromToken } from '../src/api/auth'

const jwt = (payload: object) =>
  `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`

describe('tokens', () => {
  it('takes the token out of the address and keeps the rest', () => {
    expect(tokenFromHash('#token=a.b-c_d.e')).toEqual({ token: 'a.b-c_d.e', rest: '' })
    expect(tokenFromHash('#section=2&token=x')).toEqual({ token: 'x', rest: '#section=2' })
    expect(tokenFromHash('')).toBeNull()
    expect(tokenFromHash('#token=')).toBeNull()
  })

  it('reads the person from the token, including names beyond ASCII', () => {
    expect(userFromToken(jwt({ sub: 'u1', name: 'Zoë 蔡' }))).toEqual({ id: 'u1', name: 'Zoë 蔡' })
    expect(userFromToken(jwt({ sub: 'u1' }))).toEqual({ id: 'u1', name: 'u1' })
    expect(userFromToken(jwt({ name: 'no id' }))).toBeNull()
    expect(userFromToken('garbage')).toBeNull()
  })
})
