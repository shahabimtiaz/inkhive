import { describe, expect, it } from 'vitest'
import { groupByDay, relativeTime } from '../src/lib/time'

const at = (...parts: [number, number, number, number?]) => ({
  createdAt: new Date(...parts).toISOString(),
})

describe('time', () => {
  it('groups by local day and names the recent ones', () => {
    const now = new Date(2026, 2, 10, 12)
    const items = [at(2026, 2, 10, 9), at(2026, 2, 10, 0), at(2026, 2, 9, 23), at(2025, 11, 1, 8)]
    const groups = groupByDay(items, now)
    expect(groups.map(group => group.items.length)).toEqual([2, 1, 1])
    expect(groups.map(group => group.label).slice(0, 2)).toEqual(['Today', 'Yesterday'])
    expect(groups[2]!.label).toContain('2025')
  })

  it('describes recent moments relative to now', () => {
    const now = Date.parse('2026-03-10T12:00:00Z')
    expect(relativeTime('2026-03-10T11:59:30Z', now)).toBe('just now')
    expect(relativeTime('2026-03-10T11:30:00Z', now)).toMatch(/30/)
    expect(relativeTime('2026-03-10T09:00:00Z', now)).toMatch(/3/)
    expect(relativeTime('2020-01-01T12:00:00Z', now)).toMatch(/2020/)
    expect(relativeTime('nonsense', now)).toBe('')
  })
})
