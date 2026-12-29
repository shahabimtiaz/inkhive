import path from 'node:path'
import os from 'node:os'

/** The model that writes answers to questions about the documents. */
export interface AnswerModel {
  /** `openai` means any server with that format, many local ones included. */
  provider: 'anthropic' | 'openai'
  model: string
  baseUrl: string
  apiKey: string | null
}

/** The model that turns text into numbers, so that passages are found by what they mean. */
export interface EmbeddingModel {
  model: string
  baseUrl: string
  apiKey: string | null
  documentPrefix: string
  queryPrefix: string
}

export interface AskConfig {
  answers: AnswerModel
  embeddings: EmbeddingModel | null
  /** How long a document must rest before its changes are indexed. */
  indexDelayMs: number
}

export interface Config {
  port: number
  host: string
  dataDir: string
  databaseUrl: string | null
  jwtSecret: string
  apiSecret: string | null
  workspacePassword: string | null
  corsOrigins: string[]
  /** Number of reverse proxies in front of the server. */
  trustProxy: number
  shards: number
  shardMemoryMb: number
  shardUnresponsiveMs: number
  quarantineAfter: number
  maxDocumentBytes: number
  maxMessageBytes: number
  maxUploadBytes: number
  storeDebounceMs: number
  compactAfterUpdates: number
  autoVersionMinutes: number
  webhookUrl: string | null
  webhookSecret: string | null
  /** Null while questions are turned off. */
  ask: AskConfig | null
  quiet: boolean
}

type Env = Record<string, string | undefined>

function integer(env: Env, name: string, fallback: number, min: number): number {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`${name} must be a whole number of at least ${min}, got "${raw}"`)
  }
  return value
}

function secret(env: Env, name: string, minLength: number): string | null {
  const value = env[name]
  if (!value) return null
  if (value.length < minLength) throw new Error(`${name} must be at least ${minLength} characters long`)
  return value
}

function baseUrl(env: Env, name: string): string | null {
  const value = env[name]
  if (!value) return null
  const url = URL.canParse(value) ? new URL(value) : null
  if (!url || !['http:', 'https:'].includes(url.protocol)) throw new Error(`${name} must start with http:// or https://`)
  return value.replace(/\/+$/, '')
}

const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-6'

function askConfig(env: Env): AskConfig | null {
  const provider = env.ASK_PROVIDER || null
  if (!provider) {
    // Somebody who set these expects the feature to work.
    const stray = ['ASK_MODEL', 'ASK_API_KEY', 'ASK_BASE_URL', 'EMBEDDING_MODEL', 'EMBEDDING_BASE_URL'].find((name) => env[name])
    if (stray) throw new Error(`${stray} has no effect without ASK_PROVIDER`)
    return null
  }
  if (provider !== 'anthropic' && provider !== 'openai') throw new Error('ASK_PROVIDER must be "anthropic" or "openai"')

  const apiKey = env.ASK_API_KEY || null
  const model = env.ASK_MODEL || (provider === 'anthropic' ? DEFAULT_CLAUDE_MODEL : null)
  // Documents are sent there, so it is never guessed.
  const url = baseUrl(env, 'ASK_BASE_URL') ?? (provider === 'anthropic' ? 'https://api.anthropic.com' : null)
  if (provider === 'anthropic' && !apiKey) throw new Error('ASK_API_KEY is required when ASK_PROVIDER is "anthropic"')
  if (!model || !url) throw new Error('ASK_MODEL and ASK_BASE_URL are required when ASK_PROVIDER is "openai"')

  const embeddingModel = env.EMBEDDING_MODEL || null
  const embeddingUrl = baseUrl(env, 'EMBEDDING_BASE_URL')
  if (Boolean(embeddingModel) !== Boolean(embeddingUrl)) {
    throw new Error('EMBEDDING_MODEL and EMBEDDING_BASE_URL must be set together')
  }
  return {
    answers: { provider, model, baseUrl: url, apiKey },
    embeddings:
      embeddingModel && embeddingUrl
        ? {
            model: embeddingModel,
            baseUrl: embeddingUrl,
            apiKey: env.EMBEDDING_API_KEY || null,
            documentPrefix: env.EMBEDDING_DOCUMENT_PREFIX || '',
            queryPrefix: env.EMBEDDING_QUERY_PREFIX || '',
          }
        : null,
    indexDelayMs: integer(env, 'ASK_INDEX_DELAY_SECONDS', 10, 1) * 1000,
  }
}

const MB = 1024 * 1024

export function loadConfig(env: Env = process.env): Config {
  const jwtSecret = secret(env, 'JWT_SECRET', 32)
  if (!jwtSecret) throw new Error('JWT_SECRET is required. Run "npm run setup" to create a .env file with random secrets.')

  const webhookUrl = env.WEBHOOK_URL || null
  const webhookSecret = secret(env, 'WEBHOOK_SECRET', 16)
  if (webhookUrl && !webhookSecret) throw new Error('WEBHOOK_SECRET is required when WEBHOOK_URL is set')

  return {
    port: integer(env, 'PORT', 8080, 0),
    host: env.HOST || '0.0.0.0',
    dataDir: path.resolve(env.DATA_DIR || './data'),
    databaseUrl: env.DATABASE_URL || null,
    jwtSecret,
    apiSecret: secret(env, 'API_SECRET', 32),
    workspacePassword: secret(env, 'WORKSPACE_PASSWORD', 8),
    corsOrigins: (env.CORS_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean),
    // Never "trust everything": the client could then invent its own address and escape the login limit.
    trustProxy: env.TRUST_PROXY === 'true' ? 1 : env.TRUST_PROXY === 'false' ? 0 : integer(env, 'TRUST_PROXY', 0, 0),
    shards: integer(env, 'SHARDS', Math.max(1, Math.min(4, os.availableParallelism() - 1)), 1),
    shardMemoryMb: integer(env, 'SHARD_MEMORY_MB', 1024, 64),
    shardUnresponsiveMs: integer(env, 'SHARD_UNRESPONSIVE_SECONDS', 30, 1) * 1000,
    quarantineAfter: integer(env, 'QUARANTINE_AFTER', 2, 1),
    maxDocumentBytes: integer(env, 'MAX_DOCUMENT_MB', 64, 1) * MB,
    maxMessageBytes: integer(env, 'MAX_MESSAGE_MB', 16, 1) * MB,
    maxUploadBytes: integer(env, 'MAX_UPLOAD_MB', 10, 1) * MB,
    storeDebounceMs: integer(env, 'STORE_DEBOUNCE_MS', 500, 0),
    compactAfterUpdates: integer(env, 'COMPACT_AFTER_UPDATES', 100, 1),
    autoVersionMinutes: integer(env, 'AUTO_VERSION_MINUTES', 10, 0),
    webhookUrl,
    webhookSecret,
    ask: askConfig(env),
    quiet: env.LOG_LEVEL === 'silent',
  }
}
