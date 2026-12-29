import { useEffect, useState } from 'react'
import type { Awareness } from 'y-protocols/awareness'

/** Dark enough for white initials, distinct from one another, and never the honey of the interface. */
const PEER_COLORS = [
  '#2f6f8f',
  '#8a3f7a',
  '#3f7a4b',
  '#a8472f',
  '#5a4fb0',
  '#8c6512',
  '#1f7a74',
  '#a83a5c',
]

export const colorOf = (userId: string): string => {
  let hash = 0
  for (const char of userId) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return PEER_COLORS[hash % PEER_COLORS.length]!
}

export interface Peer {
  id: string
  name: string
  color: string
  isSelf: boolean
}

/** One entry per person, however many tabs they have open; yourself first. */
const readPeers = (awareness: Awareness): Peer[] => {
  const peers = new Map<string, Peer>()
  for (const [clientId, state] of awareness.getStates()) {
    const { user } = state
    if (!user || typeof user.name !== 'string') continue
    const id = typeof user.id === 'string' ? user.id : String(clientId)
    const isSelf = clientId === awareness.clientID || (peers.get(id)?.isSelf ?? false)
    peers.set(id, { id, name: user.name, color: colorOf(id), isSelf })
  }
  return [...peers.values()].sort(
    (a, b) => Number(b.isSelf) - Number(a.isSelf) || a.name.localeCompare(b.name),
  )
}

export const usePeers = (awareness: Awareness): Peer[] => {
  const [peers, setPeers] = useState<Peer[]>([])
  useEffect(() => {
    let signature = ''
    // Fires on every caret move, so only a change of people may re-render.
    const update = () => {
      const next = readPeers(awareness)
      const nextSignature = JSON.stringify(next)
      if (nextSignature === signature) return
      signature = nextSignature
      setPeers(next)
    }
    update()
    awareness.on('change', update)
    return () => awareness.off('change', update)
  }, [awareness])
  return peers
}
