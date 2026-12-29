import type { Config } from '../config.ts'
import type { ShardPool } from '../collab/shard-pool.ts'
import { log } from '../log.ts'
import type { Storage, VersionRecord } from '../storage/storage.ts'
import type { Webhooks } from '../webhooks.ts'
import type { WorkerHost } from '../worker-host.ts'
import { workerUrl } from '../worker-url.ts'
import { closeHosts, type DecodingEvent, decodingHost, type OnDocumentCrashed } from './decoding-host.ts'

const COMPACT_AFTER_BYTES = 1024 * 1024
const COMPACT_TIMEOUT_MS = 10 * 60_000

export interface NewDocument {
  id?: string
  title?: string
  state?: Uint8Array
  text?: string
}

/** Keeps stored documents small and takes automatic versions, away from the threads that serve users. */
export class Maintenance {
  readonly #config: Config
  readonly #storage: Storage
  readonly #webhooks: Webhooks
  /** Separate workers, so that reading a document never waits for a long compaction. */
  readonly #background: WorkerHost<DecodingEvent>
  readonly #readers: WorkerHost<DecodingEvent>[]
  readonly #examining = new Set<string>()
  readonly #compacting = new Set<string>()
  readonly #compactAgain = new Set<string>()
  readonly #dirty = new Set<string>()
  readonly #versionDue = new Map<string, number>()

  constructor(
    config: Config,
    storage: Storage,
    pool: ShardPool,
    webhooks: Webhooks,
    onDocumentCrashed: OnDocumentCrashed,
  ) {
    this.#config = config
    this.#storage = storage
    this.#webhooks = webhooks
    const host = (name: string) => decodingHost(name, workerUrl('./maintenance/worker'), config, onDocumentCrashed)
    this.#background = host('maintenance')
    this.#readers = Array.from({ length: Math.max(2, config.shards) }, (_, index) => host(`reader-${index}`))

    pool.on('stored', (event) => {
      this.#dirty.add(event.documentId)
      this.#webhooks.documentUpdated(event.documentId)
      if (event.pendingUpdates >= config.compactAfterUpdates || event.pendingBytes >= COMPACT_AFTER_BYTES) {
        void this.#compact(event.documentId)
      }
      void this.#autoVersion(event.documentId, event.user)
    })
    pool.on('unloaded', (documentId) => {
      if (this.#dirty.has(documentId)) void this.#compact(documentId)
      this.#versionDue.delete(documentId)
    })
  }

  async start(): Promise<void> {
    await Promise.all([this.#background, ...this.#readers].map((host) => host.start()))
  }

  close = () => closeHosts([this.#background, ...this.#readers])

  /** These answer with a finished response body, because converting much content would hold up the main thread. */
  content = (documentId: string, format: 'json' | 'text') => this.#read<Uint8Array>('documentContent', [documentId, format])
  versionContent = (documentId: string, versionId: string) =>
    this.#read<Uint8Array>('versionContent', [documentId, versionId])
  state = (documentId: string) => this.#read<{ state: Uint8Array; text: string }>('documentState', [documentId])
  /** Turns the body of a request to create a document into its first state. */
  buildDocument = (body: Uint8Array) => this.#read<NewDocument>('buildDocument', [body])
  normalizeUpdate = (update: Uint8Array, encoding: 'v1' | 'v2') =>
    this.#read<Uint8Array>('normalizeUpdate', [update, encoding])
  /** Returns each quote as it is really written in the document now, or null when it is not there. */
  findQuotes = (documentId: string, quotes: string[]) => this.#read<(string | null)[]>('findQuotes', [documentId, quotes])

  async createVersion(
    documentId: string,
    options: { label: string | null; author: string | null; pinned: boolean },
  ): Promise<VersionRecord> {
    const version = await this.#read<VersionRecord>('createVersion', [documentId, options])
    this.#webhooks.send('version.created', documentId, { versionId: version.id, label: version.label })
    return version
  }

  /**
   * Loads a document that is suspected of having crashed a shard, away from all others. If it is the
   * cause, it crashes this worker too, and that is recorded.
   */
  async examine(documentId: string): Promise<void> {
    if (this.#examining.has(documentId)) return
    this.#examining.add(documentId)
    try {
      await this.#background.call('examine', [documentId])
      log.info('A document is not to blame for the crash of its shard', { documentId })
    } catch (error) {
      log.warn('Could not load a suspected document', { documentId, error })
    } finally {
      this.#examining.delete(documentId)
    }
  }

  /** Uses the least busy reader, so that one heavy document does not hold up the others. */
  #read<T>(method: string, args: unknown[]): Promise<T> {
    const running = this.#readers.filter((host) => host.running)
    const reader = (running.length ? running : this.#readers).reduce((best, host) => (host.load < best.load ? host : best))
    return reader.call<T>(method, args)
  }

  async #compact(documentId: string): Promise<void> {
    // The one under way may have read the log before the last edits were saved.
    if (this.#compacting.has(documentId)) return void this.#compactAgain.add(documentId)
    this.#compacting.add(documentId)
    this.#dirty.delete(documentId)
    try {
      await this.#background.call('compact', [documentId], COMPACT_TIMEOUT_MS)
    } catch (error) {
      // Not urgent: the log still holds everything and the next save tries again.
      log.warn('Could not compact a document', { documentId, error })
    } finally {
      this.#compacting.delete(documentId)
      if (this.#compactAgain.delete(documentId) && this.#dirty.has(documentId)) void this.#compact(documentId)
    }
  }

  async #autoVersion(documentId: string, author: string | null): Promise<void> {
    const interval = this.#config.autoVersionMinutes * 60_000
    if (interval === 0) return
    const now = Date.now()
    if (now < (this.#versionDue.get(documentId) ?? 0)) return
    // Set before the first await, so that quick saves in a row cannot create several versions.
    this.#versionDue.set(documentId, now + interval)
    try {
      const last = await this.#storage.lastVersionAt(documentId)
      if (last !== null && now - last < interval) {
        this.#versionDue.set(documentId, last + interval)
        return
      }
      await this.createVersion(documentId, { label: null, author, pinned: false })
    } catch (error) {
      log.warn('Could not create an automatic version', { documentId, error })
    }
  }
}
