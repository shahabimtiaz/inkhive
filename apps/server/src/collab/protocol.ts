/** Messages about client sockets, from the gateway to a shard. `socket` identifies the connection. */
export type ShardInput =
  | { type: 'open'; socket: number; documentId: string }
  | { type: 'data'; socket: number; data: Uint8Array }
  | { type: 'alive'; socket: number }
  | { type: 'closed'; socket: number }

export type ShardEvent =
  | { type: 'send'; socket: number; data: Uint8Array }
  | { type: 'close'; socket: number; code: number; reason: string }
  /** Sent right before and after the only step that can hang or crash the shard: decoding a document. */
  | { type: 'decoding'; documentId: string; alone: boolean }
  | { type: 'decoded'; documentId: string; durationMs: number; bytes: number; crashCount: number }
  | { type: 'stored'; documentId: string; pendingUpdates: number; pendingBytes: number; user: string | null }
  | { type: 'unloaded'; documentId: string }
  | { type: 'stats'; stats: ShardStats }

export interface ShardStats {
  documents: number
  connections: number
  /** Longest time the shard was blocked since the previous report. */
  eventLoopDelayMs: number
}

export type Edit =
  /** The body of `PUT /content` as it was sent, so that only the shard has to parse it. */
  | { kind: 'content'; body: Uint8Array }
  /** Made by `encodeContent`. */
  | { kind: 'restore'; content: Uint8Array }
  | { kind: 'merge'; update: Uint8Array }

/** Close codes from https://www.iana.org/assignments/websocket */
export const CLOSE = { goingAway: 1001, restart: 1012, tryAgainLater: 1013 } as const
