import { describe, expect, it } from 'vitest'
import { decodeStateFrames, TruncatedStateError } from '../src/collab/state-frames'

const frame = (...bytes: number[]) => [0, 0, bytes.length >> 8, bytes.length & 255, ...bytes]

describe('decodeStateFrames', () => {
  it('reads no frames from an empty body', () => {
    expect(decodeStateFrames(new Uint8Array())).toEqual([])
  })

  it('splits consecutive frames, including empty ones', () => {
    const bytes = new Uint8Array([...frame(1, 2, 3), ...frame(), ...frame(9)])
    expect(decodeStateFrames(bytes).map(part => [...part])).toEqual([[1, 2, 3], [], [9]])
  })

  it('reads lengths as big endian and respects the offset of a view', () => {
    const payload = Array.from({ length: 300 }, (_, index) => index % 256)
    const padded = new Uint8Array([7, 7, ...frame(...payload)])
    expect([...decodeStateFrames(padded.subarray(2))[0]!]).toEqual(payload)
  })

  it.each([
    ['a cut length', [0, 0, 1]],
    ['a cut payload', frame(1, 2, 3).slice(0, -1)],
    ['a cut second frame', [...frame(1), ...frame(2, 3).slice(0, -1)]],
    ['a page of HTML', [...new TextEncoder().encode('<!doctype html>')]],
  ])('rejects %s', (_name, bytes) => {
    expect(() => decodeStateFrames(new Uint8Array(bytes))).toThrow(TruncatedStateError)
  })
})
