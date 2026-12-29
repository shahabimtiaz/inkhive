import type { Config } from '../config.ts'
import { log } from '../log.ts'
import { memoryLimits, WorkerHost } from '../worker-host.ts'

/** Sent right before and after decoding a document, so that a crash can be traced to it. */
export type DecodingEvent = { type: 'decoding'; documentId: string } | { type: 'decoded' }

export type OnDocumentCrashed = (documentId: string, reason: string) => void

/** A thread that decodes documents, and reports the one that took it down. */
export function decodingHost(
  name: string,
  url: URL,
  config: Config,
  onDocumentCrashed: OnDocumentCrashed,
): WorkerHost<DecodingEvent> {
  let decoding: string | null = null
  return new WorkerHost<DecodingEvent>({
    name,
    url,
    workerOptions: { workerData: config, resourceLimits: memoryLimits(config.shardMemoryMb) },
    unresponsiveMs: config.shardUnresponsiveMs,
    onEvent: (event) => {
      decoding = event.type === 'decoding' ? event.documentId : null
    },
    onCrash: (reason) => {
      log.error('Worker crashed', { worker: name, reason })
      if (decoding) onDocumentCrashed(decoding, reason)
      decoding = null
    },
  })
}

/** Lets the threads finish their database work, then stops them. */
export async function closeHosts(hosts: WorkerHost<DecodingEvent>[]): Promise<void> {
  await Promise.all(
    hosts.map(async (host) => {
      await host.call('close', [], 5000).catch(() => {})
      await host.close()
    }),
  )
}
