import { type ResourceLimits, Worker, type WorkerOptions } from 'node:worker_threads'
import { unavailable, AppError } from './errors.ts'
import { log } from './log.ts'

/** Serializable form of an error thrown in a worker. */
export interface RemoteError {
  message: string
  status?: number
  code?: string
}

export type HostMessage =
  | { type: 'call'; id: number; method: string; args: unknown[] }
  | { type: 'ping' }
export type WorkerReply =
  | { type: 'ready' }
  | { type: 'pong' }
  | { type: 'result'; id: number; value: unknown }
  | { type: 'failure'; id: number; error: RemoteError }

export function toRemoteError(error: unknown): RemoteError {
  if (error instanceof AppError) return { message: error.message, status: error.status, code: error.code }
  return { message: error instanceof Error ? error.message : String(error) }
}

interface Pending {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: NodeJS.Timeout
}

export interface WorkerHostOptions<Event> {
  name: string
  url: URL
  workerOptions: WorkerOptions
  /** The worker is killed and replaced after not answering for this long. */
  unresponsiveMs: number
  onEvent(event: Event): void
  /** Called once per crash, before the replacement starts. */
  onCrash(reason: string): void
}

/**
 * A thread that exceeds its limit gets 16 MB more to stop in an orderly way. Without a limit for young
 * objects, one garbage collection can need more than that at once, and then the whole process dies.
 */
export const memoryLimits = (megabytes: number): ResourceLimits => ({
  maxOldGenerationSizeMb: megabytes,
  maxYoungGenerationSizeMb: 24,
})

const PING_INTERVAL_MS = 1000
const STARTUP_TIMEOUT_MS = 30_000
const MAX_RESTART_DELAY_MS = 10_000

/** Keeps one worker thread alive: calls into it, watches that it answers, and replaces it when it dies. */
export class WorkerHost<Event extends { type: string }> {
  readonly #options: WorkerHostOptions<Event>
  #worker: Worker | null = null
  #ready: Promise<void> = Promise.resolve()
  #calls = new Map<number, Pending>()
  #nextCall = 1
  /** Pings without an answer. Counted instead of timed, so a machine waking from sleep kills nothing. */
  #missedPings = 0
  #watchdog: NodeJS.Timeout | undefined
  #restart: NodeJS.Timeout | undefined
  #failuresInARow = 0
  #closing = false

  constructor(options: WorkerHostOptions<Event>) {
    this.#options = options
  }

  get running(): boolean {
    return this.#worker !== null
  }

  /** Calls without an answer yet. */
  get load(): number {
    return this.#calls.size
  }

  /** Resolves once the worker reported that it is ready. */
  start(): Promise<void> {
    const { name, url, workerOptions } = this.#options
    const worker = new Worker(url, { name, ...workerOptions })
    this.#worker = worker
    this.#missedPings = 0
    let failure = 'exited'
    let limitMs = Math.max(STARTUP_TIMEOUT_MS, this.#options.unresponsiveMs)

    this.#ready = new Promise((resolve, reject) => {
      worker.on('message', (message: WorkerReply | Event) => {
        if (this.#worker !== worker) return
        if (message.type === 'ready') {
          limitMs = this.#options.unresponsiveMs
          this.#missedPings = 0
          resolve()
        } else if (message.type === 'pong') {
          this.#missedPings = 0
          this.#failuresInARow = 0
        } else if (message.type === 'result' || message.type === 'failure') {
          this.#settle(message as Extract<WorkerReply, { id: number }>)
        } else {
          this.#options.onEvent(message as Event)
        }
      })
      worker.on('error', (error: Error & { code?: string }) => {
        failure = error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'out of memory' : error.message
        log.error(`Worker ${name} failed`, { error })
      })
      worker.on('exit', () => {
        reject(new Error(`Worker ${name} ${failure}`))
        this.#onExit(worker, failure)
      })
    })
    // Callers of start() and call() see the failure. Without a caller it is only a crash to recover from.
    this.#ready.catch(() => {})

    clearInterval(this.#watchdog)
    this.#watchdog = setInterval(() => {
      if (this.#missedPings * PING_INTERVAL_MS >= limitMs) {
        failure = `unresponsive for ${Math.round(limitMs / 1000)}s`
        clearInterval(this.#watchdog)
        void worker.terminate()
      } else {
        this.#missedPings++
        worker.postMessage({ type: 'ping' } satisfies HostMessage)
      }
    }, PING_INTERVAL_MS)
    this.#watchdog.unref()
    return this.#ready
  }

  post(message: object, transfer: ArrayBuffer[] = []): void {
    this.#worker?.postMessage(message, transfer)
  }

  async call<T>(method: string, args: unknown[], timeoutMs = 60_000): Promise<T> {
    if (!this.#worker) throw unavailable('The document service is restarting, try again in a moment')
    await this.#ready.catch(() => {
      throw unavailable('The document service is restarting, try again in a moment')
    })
    return new Promise<T>((resolve, reject) => {
      const id = this.#nextCall++
      const timer = setTimeout(() => {
        this.#calls.delete(id)
        reject(unavailable('The operation took too long'))
      }, timeoutMs)
      this.#calls.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
      this.post({ type: 'call', id, method, args } satisfies HostMessage)
    })
  }

  async close(): Promise<void> {
    this.#closing = true
    clearInterval(this.#watchdog)
    clearTimeout(this.#restart)
    await this.#worker?.terminate()
  }

  #settle(reply: Extract<WorkerReply, { id: number }>): void {
    const call = this.#calls.get(reply.id)
    if (!call) return
    this.#calls.delete(reply.id)
    clearTimeout(call.timer)
    if (reply.type === 'result') return call.resolve(reply.value)
    const { message, status, code } = reply.error
    call.reject(status && code ? new AppError(status, code, message) : new Error(message))
  }

  #onExit(worker: Worker, reason: string): void {
    if (this.#worker !== worker) return
    this.#worker = null
    clearInterval(this.#watchdog)
    for (const call of this.#calls.values()) {
      clearTimeout(call.timer)
      call.reject(unavailable('The document service restarted, try again in a moment'))
    }
    this.#calls.clear()
    if (this.#closing) return

    this.#options.onCrash(reason)
    const delay = Math.min(100 * 2 ** this.#failuresInARow++, MAX_RESTART_DELAY_MS)
    log.warn(`Restarting worker ${this.#options.name}`, { reason, delayMs: delay })
    this.#restart = setTimeout(() => void this.start().catch(() => {}), delay)
  }
}
