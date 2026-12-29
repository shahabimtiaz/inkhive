import { EventEmitter } from 'node:events'
import type { Config } from '../config.ts'
import { memoryLimits, WorkerHost } from '../worker-host.ts'
import { workerUrl } from '../worker-url.ts'
import type { Edit, ShardEvent, ShardInput, ShardStats } from './protocol.ts'

interface Shard {
  host: WorkerHost<ShardEvent>
  /** The document being decoded right now, and therefore the suspect if the shard dies. */
  decoding: { documentId: string; alone: boolean } | null
  stats: ShardStats
}

interface PoolEvents {
  send: [socket: number, data: Uint8Array]
  close: [socket: number, code: number, reason: string]
  shardLost: [shard: number]
  /** `alone` means that no other document was loaded, so nothing else can be the cause. */
  documentCrashed: [documentId: string, reason: string, alone: boolean]
  decoded: [event: Extract<ShardEvent, { type: 'decoded' }>]
  stored: [event: Extract<ShardEvent, { type: 'stored' }>]
  unloaded: [documentId: string]
}

const NO_STATS: ShardStats = { documents: 0, connections: 0, eventLoopDelayMs: 0 }

function hash(text: string): number {
  let value = 2166136261
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619)
  return value >>> 0
}

/** Spreads documents over worker threads. A document always belongs to the same shard. */
export class ShardPool extends EventEmitter<PoolEvents> {
  readonly #shards: Shard[]

  constructor(config: Config) {
    super()
    this.#shards = Array.from({ length: config.shards }, (_, index) => {
      const shard: Shard = {
        decoding: null,
        stats: NO_STATS,
        host: new WorkerHost<ShardEvent>({
          name: `shard-${index}`,
          url: workerUrl('./collab/shard'),
          workerOptions: { workerData: config, resourceLimits: memoryLimits(config.shardMemoryMb) },
          unresponsiveMs: config.shardUnresponsiveMs,
          onEvent: (event) => this.#onEvent(shard, event),
          onCrash: (reason) => {
            const suspect = shard.decoding
            shard.decoding = null
            shard.stats = NO_STATS
            if (suspect) this.emit('documentCrashed', suspect.documentId, reason, suspect.alone)
            this.emit('shardLost', index)
          },
        }),
      }
      return shard
    })
  }

  get healthy(): boolean {
    return this.#shards.every((shard) => shard.host.running)
  }

  get stats(): ShardStats[] {
    return this.#shards.map((shard) => shard.stats)
  }

  shardOf(documentId: string): number {
    return hash(documentId) % this.#shards.length
  }

  isRunning(shard: number): boolean {
    return this.#shards[shard]!.host.running
  }

  async start(): Promise<void> {
    await Promise.all(this.#shards.map((shard) => shard.host.start()))
  }

  post(shard: number, message: ShardInput, transfer?: ArrayBuffer[]): void {
    this.#shards[shard]!.host.post(message, transfer)
  }

  /** Saves everything typed so far, so a following read sees it. */
  flush(documentId: string): Promise<void> {
    return this.#host(documentId).call('flush', [documentId])
  }

  edit(documentId: string, change: Edit, user: { id: string; name: string }, notice?: object): Promise<void> {
    return this.#host(documentId).call('edit', [documentId, change, user, notice])
  }

  /** Disconnects all editors of a deleted document. */
  remove(documentId: string): Promise<void> {
    return this.#host(documentId).call('remove', [documentId])
  }

  async close(timeoutMs: number): Promise<void> {
    await Promise.allSettled(this.#shards.map((shard) => shard.host.call('shutdown', [], timeoutMs)))
    await Promise.all(this.#shards.map((shard) => shard.host.close()))
  }

  #host(documentId: string) {
    return this.#shards[this.shardOf(documentId)]!.host
  }

  #onEvent(shard: Shard, event: ShardEvent): void {
    switch (event.type) {
      case 'send':
        this.emit('send', event.socket, event.data)
        break
      case 'close':
        this.emit('close', event.socket, event.code, event.reason)
        break
      case 'decoding':
        shard.decoding = event
        break
      case 'decoded':
        shard.decoding = null
        this.emit('decoded', event)
        break
      case 'stored':
        this.emit('stored', event)
        break
      case 'unloaded':
        this.emit('unloaded', event.documentId)
        break
      case 'stats':
        shard.stats = event.stats
        break
    }
  }
}
