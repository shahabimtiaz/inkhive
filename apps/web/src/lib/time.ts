const RELATIVE = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['minute', 60],
  ['hour', 3_600],
  ['day', 86_400],
]

export const relativeTime = (iso: string, now = Date.now()): string => {
  const date = new Date(iso)
  const seconds = (now - date.getTime()) / 1000
  if (Number.isNaN(seconds)) return ''
  if (seconds < 60) return 'just now'
  if (seconds >= 7 * 86_400) return date.toLocaleDateString(undefined, { dateStyle: 'medium' })
  const [unit, size] = STEPS.findLast(([, step]) => seconds >= step)!
  return RELATIVE.format(-Math.floor(seconds / size), unit)
}

export const clockTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString(undefined, { timeStyle: 'short' })

export const fullTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

/** Groups items, already sorted by time, under the local day they belong to. */
export const groupByDay = <T extends { createdAt: string }>(
  items: T[],
  now = new Date(),
): { label: string; items: T[] }[] => {
  const groups: { day: number; label: string; items: T[] }[] = []
  for (const item of items) {
    const date = new Date(item.createdAt)
    const day = startOfDay(date)
    const last = groups.at(-1)
    if (last?.day === day) {
      last.items.push(item)
      continue
    }
    // Rounded, because days with a clock change are an hour longer or shorter.
    const daysAgo = Math.round((startOfDay(now) - day) / 86_400_000)
    const label =
      daysAgo === 0
        ? 'Today'
        : daysAgo === 1
          ? 'Yesterday'
          : date.toLocaleDateString(undefined, { dateStyle: 'long' })
    groups.push({ day, label, items: [item] })
  }
  return groups.map(({ label, items: grouped }) => ({ label, items: grouped }))
}
