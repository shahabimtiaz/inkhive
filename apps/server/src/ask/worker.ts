import { setImmediate as nextTurn } from 'node:timers/promises'
import { workerData } from 'node:worker_threads'
import type { Config } from '../config.ts'
import { readContent } from '../content/prosemirror.ts'
import { log, silenceLogs } from '../log.ts'
import { storedDocuments } from '../maintenance/decoding.ts'
import { type NewPassage, openStorage, type PassageRecord, type ScannedPassage } from '../storage/storage.ts'
import { serve } from '../worker-runtime.ts'
import { embed, embeddingKey } from './embeddings.ts'
import { splitIntoPassages, toStoredPassage, withContext } from './passages.ts'
import { ProviderError } from './provider.ts'
import { Ranking } from './ranking.ts'
import { type Pair, type RelatedPassages, relatedPairs } from './related.ts'
import { SharedScans } from './shared-scans.ts'
import { searchTerms } from './words.ts'

/** Runs in two worker threads: one keeps the index up to date, the other one searches it. */

const config = workerData as Config
const { embeddings, indexDelayMs } = config.ask!
const storage = openStorage(config, 2)
const withStoredDocument = storedDocuments(storage)
const scans = new SharedScans((options) => storage.scanPassages(options))
silenceLogs(config.quiet)

const MAX_STALE = 1000
/** A document that is edited without a pause is indexed this often. */
const BUSY_INTERVAL_MS = 5 * 60_000
const EMBEDDING_BATCH = 32
const QUESTION_TIMEOUT_MS = 10_000
const SCAN_STEP = 1000
/** Every passage is compared with every other one, so twice as many take four times as long. */
const MAX_COMPARED = 2000

async function prepare(): Promise<void> {
  if (embeddings) await storage.keepVectorsOf(embeddingKey(embeddings))
}

/** Which documents to index now, and whether others have to rest first. */
async function findStale(): Promise<{ ready: string[]; resting: boolean }> {
  const now = Date.now()
  const stale = await storage.staleDocuments(MAX_STALE)
  const ready = stale.filter(
    ({ updatedAt, indexedAt }) =>
      indexedAt === null || updatedAt <= now - indexDelayMs || indexedAt <= now - BUSY_INTERVAL_MS,
  )
  return { ready: ready.map((document) => document.id), resting: ready.length < stale.length }
}

async function indexDocument(documentId: string): Promise<void> {
  // Read before the content: then a change in between only means that it is indexed once more.
  const document = await storage.getDocument(documentId)
  if (!document) return
  // Loading it could take this thread down. Releasing it from quarantine brings it back here.
  const passages =
    document.status === 'ok' ? await withStoredDocument(documentId, (content) => splitIntoPassages(readContent(content))) : []

  const stored: NewPassage[] = []
  for (const passage of passages) {
    stored.push(toStoredPassage(document.title, passage))
    if (stored.length % 100 === 0) await nextTurn()
  }
  await storage.savePassages(document, stored)
}

/** Gives some passages their vector. Returns false when there was nothing to do. */
async function embedNext(): Promise<boolean> {
  if (!embeddings) return false
  const passages = await storage.passagesWithoutVector(EMBEDDING_BATCH)
  if (passages.length === 0) return false
  const texts = passages.map((passage) => embeddings.documentPrefix + withContext(passage.title, passage))
  const key = embeddingKey(embeddings)
  try {
    const vectors = await embed(embeddings, texts)
    await storage.saveVectors(key, passages.map(({ id }, index) => ({ id, vector: vectors[index]! })))
  } catch (error) {
    if (!(error instanceof ProviderError) || !error.refusedInput || passages.length === 1) throw error
    // One text that the model does not accept must not keep the others out.
    const results: { id: number; vector: Uint8Array | null }[] = []
    for (const [index, { id }] of passages.entries()) {
      const vector = await embed(embeddings, [texts[index]!]).then(
        ([only]) => only!,
        (reason: unknown) => {
          if (reason instanceof ProviderError && reason.refusedInput) return null
          throw reason
        },
      )
      results.push({ id, vector })
    }
    if (results.every((result) => result.vector === null)) throw error
    log.warn('The embedding model refused some passages', { count: results.filter((result) => !result.vector).length })
    await storage.saveVectors(key, results)
  }
  return true
}

/** The passages that fit a question best, best first. `patterns` are the documents the person may open. */
async function search(question: string, limit: number, patterns?: string[]): Promise<PassageRecord[]> {
  const vector = await embedQuestion(question)
  const ranking = new Ranking(searchTerms(question), vector)
  await scans.rank(ranking, { patterns, vectors: vector !== null })
  const ids = ranking.best()
  const found = new Map((await storage.readPassages(ids)).map((passage) => [passage.id, passage]))
  return ids.flatMap((id) => found.get(id) ?? []).slice(0, limit)
}

/** Without a vector the search goes by words alone, which is better than no answer. */
async function embedQuestion(question: string): Promise<Uint8Array | null> {
  if (!embeddings) return null
  try {
    return (await embed(embeddings, [embeddings.queryPrefix + question], QUESTION_TIMEOUT_MS))[0]!
  } catch (error) {
    log.warn('Searching by words only, the embedding model does not answer', { error })
    return null
  }
}

/** At most `limit` pairs of passages worth comparing. Of very many passages, only the newest are considered. */
async function related(limit: number, patterns?: string[]): Promise<RelatedPassages> {
  let passages: ScannedPassage[] = []
  let total = 0
  for (let after = 0; ; ) {
    const step = await storage.scanPassages({ after, limit: SCAN_STEP, patterns, vectors: embeddings !== null })
    passages = [...passages, ...step].slice(-MAX_COMPARED)
    total += step.length
    if (step.length < SCAN_STEP) break
    after = step.at(-1)!.id
    await nextTurn()
  }
  const { elsewhere, inDocument } = await relatedPairs(passages)
  const others = await withoutCopies(elsewhere, limit)
  const own = await withoutCopies(inDocument, limit)
  // A quarter is for pairs within a document, and what one kind does not need is for the other one.
  const ownCount = Math.min(own.length, Math.max(Math.floor(limit / 4), limit - others.length))
  return { pairs: [...others.slice(0, limit - ownCount), ...own.slice(0, ownCount)], compared: passages.length, total }
}

/** The first pairs whose texts differ. A copy of a document agrees with it. */
async function withoutCopies(pairs: Pair[], limit: number): Promise<Pair[]> {
  const kept: Pair[] = []
  for (let start = 0; start < pairs.length && kept.length < limit; start += limit) {
    const step = pairs.slice(start, start + limit)
    const found = await storage.readPassages([...new Set(step.flat())])
    const texts = new Map(found.map((passage) => [passage.id, passage.text]))
    kept.push(...step.filter(([a, b]) => texts.has(a) && texts.has(b) && texts.get(a) !== texts.get(b)))
  }
  return kept.slice(0, limit)
}

/** Two passages as they are in the index now, or null when one of them was changed or deleted. */
async function readPair(pair: Pair): Promise<[PassageRecord, PassageRecord] | null> {
  const found = await storage.readPassages(pair)
  const [first, second] = pair.map((id) => found.find((passage) => passage.id === id))
  return first && second ? [first, second] : null
}

serve({ prepare, findStale, indexDocument, embedNext, search, related, readPair, close: () => storage.close() })
