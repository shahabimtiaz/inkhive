const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** Versions younger than `maxAge` are thinned out to one per `every`. */
export const RETENTION_TIERS = [
  { maxAge: HOUR, every: 5 * MINUTE },
  { maxAge: DAY, every: HOUR },
  { maxAge: 3 * DAY, every: 6 * HOUR },
  { maxAge: 30 * DAY, every: DAY },
  { maxAge: 365 * DAY, every: 7 * DAY },
]

interface Candidate {
  id: string
  createdAt: number
  pinned: boolean
}

/**
 * Picks the automatic versions to delete. Time is cut into fixed slots per tier and the oldest version
 * of each slot stays, so running this often gives the same result as running it once.
 * Pinned versions and the newest version always stay.
 */
export function versionsToDelete(versions: Candidate[], now: number): string[] {
  const newestFirst = [...versions].sort((a, b) => b.createdAt - a.createdAt)
  const occupied = new Set<string>()
  const expired: string[] = []
  const newest = newestFirst[0]

  for (const version of newestFirst.reverse()) {
    if (version.pinned || version === newest) continue
    const age = now - version.createdAt
    const tier = RETENTION_TIERS.find(({ maxAge }) => age <= maxAge)
    const slot = tier && `${tier.every}:${Math.floor(version.createdAt / tier.every)}`
    if (!slot || occupied.has(slot)) expired.push(version.id)
    else occupied.add(slot)
  }
  return expired
}
