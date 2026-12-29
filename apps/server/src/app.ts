import type { AddressInfo } from 'node:net'
import { Ask } from './ask/ask.ts'
import { Authenticator } from './auth.ts'
import { Gateway } from './collab/gateway.ts'
import { ShardPool } from './collab/shard-pool.ts'
import type { Config } from './config.ts'
import { FileStore } from './http/files.ts'
import { createHttpServer } from './http/server.ts'
import { log, silenceLogs } from './log.ts'
import { Maintenance } from './maintenance/maintenance.ts'
import { Metrics } from './metrics.ts'
import { openStorage } from './storage/storage.ts'
import { Webhooks } from './webhooks.ts'

const SHUTDOWN_TIMEOUT_MS = 20_000

export interface App {
  port: number
  close(): Promise<void>
}

export async function startApp(config: Config): Promise<App> {
  silenceLogs(config.quiet)
  const storage = openStorage(config)
  await storage.migrate()
  const files = new FileStore(config.dataDir)
  await files.init()

  const webhooks = new Webhooks(config)
  const pool = new ShardPool(config)
  // A document that keeps taking threads down is set aside, or reconnecting clients would crash them forever.
  const recordCrash = async (documentId: string, reason: string) => {
    log.error('A document crashed the thread that loaded it', { documentId, reason })
    try {
      const document = await storage.recordCrash(documentId, config.quarantineAfter)
      if (document?.status !== 'quarantined') return
      log.error('Document quarantined', { documentId })
      webhooks.send('document.quarantined', documentId, { reason })
    } catch (error) {
      log.error('Could not record a crash', { documentId, error })
    }
  }
  const maintenance = new Maintenance(config, storage, pool, webhooks, recordCrash)
  const ask = config.ask && new Ask({ ...config, ask: config.ask }, maintenance, recordCrash)
  if (ask) pool.on('stored', ask.documentsChanged)
  const metrics = new Metrics(pool)

  pool.on('documentCrashed', (documentId, reason, alone) => {
    // With others around, the shard may just have been full. Then the document has to show what it does alone.
    if (alone) void recordCrash(documentId, reason)
    else void maintenance.examine(documentId)
  })
  pool.on('decoded', ({ documentId, durationMs, bytes, crashCount }) => {
    if (durationMs > 1000) log.warn('Slow document', { documentId, durationMs: Math.round(durationMs), bytes })
    if (crashCount === 0) return
    storage.resetCrashCount(documentId).catch((error) => log.error('Could not reset crash count', { documentId, error }))
  })

  await Promise.all([pool.start(), maintenance.start(), ask?.start()])

  let gateway: Gateway
  const http = await createHttpServer({
    config,
    storage,
    auth: new Authenticator(config),
    pool,
    maintenance,
    ask,
    webhooks,
    files,
    metrics,
    gateway: () => gateway,
  })
  gateway = new Gateway(http.server, pool, config)
  await http.listen({ port: config.port, host: config.host })
  const { port } = http.server.address() as AddressInfo
  log.info('Inkhive is ready', { port, shards: config.shards, database: config.databaseUrl ? 'postgres' : 'sqlite' })

  let closing: Promise<void> | undefined
  const close = async () => {
    gateway.close()
    await pool.close(SHUTDOWN_TIMEOUT_MS)
    gateway.terminate()
    webhooks.close()
    await http.close()
    await Promise.all([maintenance.close(), ask?.close()])
    await storage.close()
  }
  return { port, close: () => (closing ??= close()) }
}
