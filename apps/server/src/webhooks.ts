import { createHmac } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Config } from './config.ts'
import { log } from './log.ts'

export type WebhookEvent =
  | 'document.created'
  | 'document.updated'
  | 'document.deleted'
  | 'document.restored'
  | 'document.quarantined'
  | 'version.created'

const RETRY_DELAYS_MS = [1000, 5000, 30_000]
const UPDATE_WINDOW_MS = 5000
const MAX_QUEUED = 1000

export class Webhooks {
  readonly #url: string | null
  readonly #secret: string
  readonly #stopped = new AbortController()
  readonly #recentUpdates = new Map<string, NodeJS.Timeout>()
  #queued = 0

  constructor(config: Pick<Config, 'webhookUrl' | 'webhookSecret'>) {
    this.#url = config.webhookUrl
    this.#secret = config.webhookSecret ?? ''
  }

  /** Several saves within a few seconds are reported once, after the last one of the window. */
  documentUpdated(documentId: string): void {
    if (!this.#url || this.#recentUpdates.has(documentId)) return
    const timer = setTimeout(() => {
      this.#recentUpdates.delete(documentId)
      this.send('document.updated', documentId)
    }, UPDATE_WINDOW_MS)
    this.#recentUpdates.set(documentId, timer)
  }

  send(event: WebhookEvent, documentId: string, data: object = {}): void {
    if (!this.#url || this.#stopped.signal.aborted) return
    if (this.#queued >= MAX_QUEUED) {
      log.error('Dropped a webhook because too many are waiting', { event, documentId })
      return
    }
    const body = JSON.stringify({ event, documentId, at: new Date().toISOString(), data })
    this.#queued++
    void this.#deliver(this.#url, event, body).finally(() => this.#queued--)
  }

  close(): void {
    this.#stopped.abort()
    for (const timer of this.#recentUpdates.values()) clearTimeout(timer)
  }

  async #deliver(url: string, event: string, body: string): Promise<void> {
    const signature = createHmac('sha256', this.#secret).update(body).digest('hex')
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-inkhive-signature': `sha256=${signature}` },
          body,
          redirect: 'error',
          signal: AbortSignal.any([this.#stopped.signal, AbortSignal.timeout(10_000)]),
        })
        await response.body?.cancel()
        if (response.ok) return
        throw new Error(`HTTP ${response.status}`)
      } catch (error) {
        const delay = RETRY_DELAYS_MS[attempt]
        if (this.#stopped.signal.aborted) return
        if (delay === undefined) {
          log.error('Gave up on a webhook', { event, error })
          return
        }
        await sleep(delay, undefined, { signal: this.#stopped.signal }).catch(() => {})
      }
    }
  }
}
