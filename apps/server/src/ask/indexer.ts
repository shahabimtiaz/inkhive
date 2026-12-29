import type { AskConfig } from '../config.ts'
import { log } from '../log.ts'
import type { DecodingEvent } from '../maintenance/decoding-host.ts'
import type { WorkerHost } from '../worker-host.ts'

const TIMEOUT_MS = 10 * 60_000
const FIRST_RETRY_MS = 5000
const MAX_RETRY_MS = 10 * 60_000
/** Finds changes that nobody announced, such as those another server made in the same database. */
const REGULAR_CHECK_MS = 60_000

/**
 * Decides when the index is brought up to date. What has to be done is read from the database every
 * time, so nothing is lost by a restart, a crash or a provider that is down for a day.
 */
export class Indexer {
  readonly #config: AskConfig
  readonly #host: WorkerHost<DecodingEvent>
  /** Documents that could not be indexed, and when to try again. */
  readonly #failed = new Map<string, { attempts: number; retryAt: number }>()
  #timer: NodeJS.Timeout | undefined
  #dueAt = Infinity
  #running = false
  #failuresInARow = 0
  #upToDate = false
  /** Counts what was announced, to notice what arrives while a run is under way. */
  #changes = 0
  #closed = false

  constructor(config: AskConfig, host: WorkerHost<DecodingEvent>) {
    this.#config = config
    this.#host = host
  }

  /** False while there are documents whose latest content cannot be found yet. */
  get upToDate(): boolean {
    return this.#upToDate
  }

  start(): void {
    this.#schedule(0)
  }

  /** Something was created or edited. */
  changed = (): void => {
    this.#upToDate = false
    this.#changes++
    // A little longer than the time a document has to rest, or it would just miss it.
    this.#schedule(this.#config.indexDelayMs + 50)
  }

  close(): void {
    this.#closed = true
    clearTimeout(this.#timer)
  }

  /** Keeps the earlier one of two appointments. */
  #schedule(delayMs: number): void {
    const dueAt = Date.now() + delayMs
    if (this.#closed || dueAt >= this.#dueAt) return
    clearTimeout(this.#timer)
    this.#dueAt = dueAt
    this.#timer = setTimeout(() => {
      this.#dueAt = Infinity
      void this.#run()
    }, delayMs)
    this.#timer.unref()
  }

  async #run(): Promise<void> {
    if (this.#running) return this.#schedule(1000)
    this.#running = true
    const changes = this.#changes
    try {
      await this.#host.call('prepare', [], TIMEOUT_MS)
      const complete = await this.#indexDocuments()
      while (!this.#closed && (await this.#host.call<boolean>('embedNext', [], TIMEOUT_MS)));
      this.#failuresInARow = 0
      // What changed in the meantime may have been missed. Its own run is already on the way.
      this.#upToDate = complete && changes === this.#changes
      this.#schedule(complete ? REGULAR_CHECK_MS : this.#config.indexDelayMs + 1000)
    } catch (error) {
      if (this.#closed) return
      const retryMs = Math.min(FIRST_RETRY_MS * 2 ** this.#failuresInARow++, MAX_RETRY_MS)
      log.warn('Could not bring the index for questions up to date', { retryMs, error })
      this.#schedule(retryMs)
    } finally {
      this.#running = false
    }
  }

  /** Returns whether all documents are indexed now. */
  async #indexDocuments(): Promise<boolean> {
    for (;;) {
      const { ready, resting } = await this.#host.call<{ ready: string[]; resting: boolean }>('findStale', [])
      const now = Date.now()
      const next = ready.filter((id) => (this.#failed.get(id)?.retryAt ?? 0) <= now)
      if (next.length === 0) return ready.length === 0 && !resting
      for (const documentId of next) {
        if (this.#closed) return false
        await this.#indexDocument(documentId)
      }
    }
  }

  /** One document that cannot be read must not keep the others from being indexed. */
  async #indexDocument(documentId: string): Promise<void> {
    try {
      await this.#host.call('indexDocument', [documentId], TIMEOUT_MS)
      this.#failed.delete(documentId)
    } catch (error) {
      if (this.#closed) return
      const attempts = (this.#failed.get(documentId)?.attempts ?? 0) + 1
      const retryMs = Math.min(FIRST_RETRY_MS * 2 ** attempts, MAX_RETRY_MS)
      this.#failed.set(documentId, { attempts, retryAt: Date.now() + retryMs })
      log.warn('Could not index a document for questions', { documentId, retryMs, error })
      // It took the thread down. The next document would fail only because the thread is still restarting.
      if (!this.#host.running) throw error
    }
  }
}
