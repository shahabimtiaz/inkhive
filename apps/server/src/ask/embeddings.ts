import { createHash } from 'node:crypto'
import type { EmbeddingModel } from '../config.ts'
import { isObject } from '../content/prosemirror.ts'
import { postJson, ProviderError } from './provider.ts'
import { packVector } from './vectors.ts'

const TIMEOUT_MS = 60_000

/** Changes with everything that makes vectors incomparable. */
export const embeddingKey = ({ model, documentPrefix }: EmbeddingModel) =>
  createHash('sha256').update(`${model}\0${documentPrefix}`).digest('base64url').slice(0, 22)

/** One vector per text, in the same order. */
export async function embed(config: EmbeddingModel, texts: string[], timeoutMs = TIMEOUT_MS): Promise<Uint8Array[]> {
  const body = await postJson(config, '/embeddings', { model: config.model, input: texts }, AbortSignal.timeout(timeoutMs))
  const items = isObject(body) && Array.isArray(body.data) ? body.data : []
  const vectors = new Array<Uint8Array | undefined>(texts.length).fill(undefined)
  items.forEach((item: unknown, position) => {
    if (!isObject(item) || !Array.isArray(item.embedding) || item.embedding.length === 0) return
    if (!item.embedding.every(Number.isFinite)) return
    const index = typeof item.index === 'number' ? item.index : position
    if (index < vectors.length) vectors[index] = packVector(item.embedding)
  })
  return vectors.map((vector) => {
    if (!vector) throw new ProviderError('The embedding model did not return a vector for every text')
    return vector
  })
}
