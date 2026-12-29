import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as Y from 'yjs'
import { accessTo, Authenticator, type Identity } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { applyUpdates, frameUpdates } from '../src/content/state.ts'
import { isDocumentId } from '../src/document-id.ts'
import { detectImageType } from '../src/http/files.ts'
import { versionsToDelete } from '../src/maintenance/retention.ts'
import { API_SECRET, JWT_SECRET, token } from './helpers.ts'

const auth = new Authenticator({ jwtSecret: JWT_SECRET, apiSecret: API_SECRET })

test('access follows exact ids and prefixes, and read-only wins', () => {
  const identity: Identity = { id: 'u', name: 'U', admin: false, write: ['a', 'team-*'], read: ['team-x'], expiresAt: null }
  assert.equal(accessTo(identity, 'a'), 'write')
  assert.equal(accessTo(identity, 'ab'), null)
  assert.equal(accessTo(identity, 'team-1'), 'write')
  assert.equal(accessTo(identity, 'team-x'), 'read')
  assert.equal(accessTo({ ...identity, write: [], read: [] }, 'a'), null)
})

test('only valid credentials are accepted', async () => {
  const unsigned = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"sub":"x","allowedDocumentNames":["*"]}').toString('base64url')}.`
  assert.equal((await auth.identify(API_SECRET))?.admin, true)
  assert.equal((await auth.identify(await token()))?.id, 'user-1')
  assert.equal(await auth.identify(undefined), null)
  assert.equal(await auth.identify('nonsense'), null)
  assert.equal(await auth.identify(unsigned), null)
  assert.equal(await auth.identify(await token({}, 'another-secret-that-is-long-enough!!')), null)
  assert.equal(await auth.identify(await token({ exp: 1000 })), null)
  assert.equal(await auth.identify(await token({ sub: undefined })), null)
  assert.equal(await auth.identify(await token({ sub: 5 })), null)
})

test('a token without document lists has no access', async () => {
  const identity = await auth.identify(await token({}))
  assert.equal(accessTo(identity!, 'anything'), null)
})

test('configuration problems are reported at startup', () => {
  assert.throws(() => loadConfig({}), /JWT_SECRET is required/)
  assert.throws(() => loadConfig({ JWT_SECRET: 'short' }), /at least 32/)
  assert.throws(() => loadConfig({ JWT_SECRET, PORT: 'abc' }), /PORT/)
  assert.throws(() => loadConfig({ JWT_SECRET, WEBHOOK_URL: 'http://x.test' }), /WEBHOOK_SECRET/)
  assert.throws(() => loadConfig({ JWT_SECRET, TRUST_PROXY: 'yes' }), /TRUST_PROXY/)
})

test('only as many proxies are trusted as were configured', () => {
  const trusted = (TRUST_PROXY?: string) => loadConfig({ JWT_SECRET, TRUST_PROXY }).trustProxy
  assert.deepEqual([trusted(), trusted('false'), trusted('true'), trusted('2')], [0, 0, 1, 2])
})

test('document ids are plain', () => {
  for (const id of ['a', 'team-1.notes', 'A:b_c']) assert.ok(isDocumentId(id), id)
  for (const id of ['', '.', '../x', 'a/b', 'a b', 'ä', 'x'.repeat(129), 5, null]) assert.ok(!isDocumentId(id), String(id))
})

test('framed updates can be read back', () => {
  const source = new Y.Doc()
  const updates: Uint8Array[] = []
  source.on('update', (update: Uint8Array) => updates.push(update))
  source.getText('t').insert(0, 'hello')
  source.getText('t').insert(5, ' world')
  const frame = frameUpdates(updates)
  const read: Uint8Array[] = []
  for (let offset = 0; offset < frame.length; ) {
    const length = frame.readUInt32BE(offset)
    read.push(frame.subarray(offset + 4, offset + 4 + length))
    offset += 4 + length
  }
  const copy = new Y.Doc()
  applyUpdates(copy, read)
  assert.equal(copy.getText('t').toString(), 'hello world')
  assert.equal(frameUpdates([]).length, 0)
})

test('image types come from the bytes', () => {
  assert.equal(detectImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png')
  assert.equal(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
  assert.equal(detectImageType(Buffer.from('GIF89a')), 'image/gif')
  assert.equal(detectImageType(Buffer.from('RIFF0000WEBP')), 'image/webp')
  assert.equal(detectImageType(Buffer.from('<svg onload="alert(1)">')), null)
  assert.equal(detectImageType(Buffer.alloc(0)), null)
})

test('retention thins out old versions and is stable when repeated', () => {
  const now = Date.UTC(2026, 0, 31, 12)
  const minute = 60_000
  // One version a minute for two days, one of them named.
  const versions = Array.from({ length: 2 * 24 * 60 }, (_, i) => ({
    id: String(i),
    createdAt: now - i * minute,
    pinned: i === 1001,
  }))
  const expired = new Set(versionsToDelete(versions, now))
  const kept = versions.filter((version) => !expired.has(version.id))
  assert.ok(!expired.has('0'), 'the newest stays')
  assert.ok(!expired.has('1001'), 'pinned versions stay')
  const lastHour = kept.filter((version) => now - version.createdAt <= 60 * minute).length
  assert.ok(lastHour >= 12 && lastHour <= 14, `one per 5 minutes in the last hour, got ${lastHour}`)
  assert.ok(kept.length < 50, `thinned out, kept ${kept.length}`)
  assert.deepEqual(versionsToDelete(kept, now), [])
  assert.deepEqual(versionsToDelete([{ id: 'a', createdAt: 0, pinned: false }, versions[0]!], now), ['a'])
})
