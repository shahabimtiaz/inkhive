import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { ShardPool } from '../src/collab/shard-pool.ts'
import { Maintenance } from '../src/maintenance/maintenance.ts'
import { openStorage } from '../src/storage/storage.ts'
import { Webhooks } from '../src/webhooks.ts'
import { tempDir, testConfig, until } from './helpers.ts'

test('a document that is closed while its log is being merged is merged once more', async (t) => {
  const config = testConfig(await tempDir(t), { autoVersionMinutes: 0 })
  const storage = openStorage(config)
  t.after(() => storage.close())
  await storage.migrate()
  await storage.createDocument({ id: 'a', title: 'T' })
  await storage.appendUpdate('a', Uint8Array.of(0, 0))

  const pool = new EventEmitter()
  const maintenance = new Maintenance(config, storage, pool as ShardPool, new Webhooks(config), () => {})
  t.after(() => maintenance.close())
  await maintenance.start()
  const stored = (pendingUpdates: number) => pool.emit('stored', { type: 'stored', documentId: 'a', pendingUpdates, pendingBytes: 2, user: null })
  stored(config.compactAfterUpdates)
  // The first merge has begun and may already have read the log when these two arrive.
  stored(1)
  pool.emit('unloaded', 'a')

  const merges = async () => (await storage.loadState('a'))!.revision
  await until(async () => (await merges()) === 2, 'the last edit is merged too')
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(await merges(), 2, 'and not again and again')
})
