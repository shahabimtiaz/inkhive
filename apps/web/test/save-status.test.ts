import { describe, expect, it } from 'vitest'
import { saveStatus } from '../src/collab/save-status'

describe('saveStatus', () => {
  it('reports the connection first', () => {
    expect(saveStatus({ connection: 'connecting', unsynced: true, unstored: true, delayed: false })).toBe(
      'connecting',
    )
    expect(saveStatus({ connection: 'offline', unsynced: false, unstored: false, delayed: true })).toBe('offline')
  })

  it('is saved only once the server confirmed and stored every edit', () => {
    const state = { connection: 'connected', delayed: false } as const
    expect(saveStatus({ ...state, unsynced: true, unstored: true })).toBe('saving')
    expect(saveStatus({ ...state, unsynced: false, unstored: true })).toBe('saving')
    expect(saveStatus({ ...state, unsynced: false, unstored: false })).toBe('saved')
  })

  it('says so when the server cannot store changes yet', () => {
    expect(
      saveStatus({ connection: 'connected', unsynced: false, unstored: true, delayed: true }),
    ).toBe('delayed')
  })
})
