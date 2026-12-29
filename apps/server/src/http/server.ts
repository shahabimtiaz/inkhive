import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import rateLimit from '@fastify/rate-limit'
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import type { Ask } from '../ask/ask.ts'
import { type Access, accessTo, type Authenticator, type Identity, secretsMatch } from '../auth.ts'
import type { Gateway } from '../collab/gateway.ts'
import type { ShardPool } from '../collab/shard-pool.ts'
import type { Config } from '../config.ts'
import { parseCreateRequest } from '../content/requests.ts'
import { frameUpdates } from '../content/state.ts'
import { isDocumentId } from '../document-id.ts'
import { AppError, badRequest, forbidden, notFound, quarantined, unauthorized } from '../errors.ts'
import { log } from '../log.ts'
import type { Maintenance, NewDocument } from '../maintenance/maintenance.ts'
import type { Metrics } from '../metrics.ts'
import type { DocumentRecord, Storage, VersionRecord } from '../storage/storage.ts'
import { VERSION } from '../version.ts'
import type { Webhooks } from '../webhooks.ts'
import { detectImageType, FileStore } from './files.ts'

export interface Services {
  config: Config
  storage: Storage
  auth: Authenticator
  pool: ShardPool
  maintenance: Maintenance
  /** Null while questions are turned off. */
  ask: Ask | null
  webhooks: Webhooks
  files: FileStore
  metrics: Metrics
  gateway(): Gateway
}

declare module 'fastify' {
  interface FastifyRequest {
    identity: Identity
  }
}

const iso = (time: number) => new Date(time).toISOString()

const title = { type: 'string', maxLength: 300 } as const
const label = { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' } as const
const object = <P extends object>(properties: P, required: (keyof P & string)[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

/** Bigger bodies are parsed in a worker. */
const SMALL_BODY_BYTES = 64 * 1024

/** Sends a body that a worker has already converted to JSON. */
const sendJson = (reply: FastifyReply, body: Uint8Array) =>
  reply.type('application/json; charset=utf-8').send(Buffer.from(body.buffer, body.byteOffset, body.byteLength))

/** Limits what one person can have a model do. */
const askLimit = {
  timeWindow: '1 minute',
  // Runs after the credential was checked. A backend asks for many people, so it has to limit them itself.
  hook: 'preHandler',
  keyGenerator: (request: FastifyRequest) => request.identity.id,
  allowList: (request: FastifyRequest) => request.identity.admin,
} as const

const askDisabled = () => new AppError(403, 'ask_disabled', 'Asking questions is turned off')

/** Nobody pays for an answer that nobody waits for. */
function goneSignal(reply: FastifyReply): AbortSignal {
  const gone = new AbortController()
  reply.raw.on('close', () => gone.abort())
  return gone.signal
}

function encodeCursor(document: DocumentRecord): string {
  return Buffer.from(JSON.stringify([document.updatedAt, document.id])).toString('base64url')
}

function decodeCursor(cursor: string): { updatedAt: number; id: string } {
  try {
    const [updatedAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as unknown[]
    if (Number.isSafeInteger(updatedAt) && isDocumentId(id)) return { updatedAt: updatedAt as number, id }
  } catch {
    // Reported below.
  }
  throw badRequest('Invalid cursor')
}

export async function createHttpServer(services: Services): Promise<FastifyInstance> {
  const { config, storage, auth, pool, maintenance, ask, webhooks, files, metrics } = services

  const app = Fastify({
    trustProxy: (_address, hop) => hop < config.trustProxy,
    bodyLimit: config.maxMessageBytes,
    forceCloseConnections: true,
    // Report mistakes instead of silently converting values or dropping unknown fields.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  })
  await app.register(cors, {
    origin: config.corsOrigins.includes('*') ? '*' : config.corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    maxAge: 600,
  })
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) =>
      new AppError(429, 'too_many_requests', `Too many attempts, try again in ${context.after}`),
  })
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1, fields: 0 } })
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => done(null, body))

  app.setErrorHandler((error: FastifyError, request, reply) => {
    let known: AppError
    if (error instanceof AppError) known = error
    else if (error.statusCode && error.statusCode < 500) {
      known = new AppError(error.statusCode, error.statusCode === 413 ? 'too_large' : 'bad_request', error.message)
    } else {
      log.error('Request failed', { method: request.method, url: request.routeOptions.url, error })
      known = new AppError(500, 'internal', 'Something went wrong')
    }
    return reply.status(known.status).send({ error: { code: known.code, message: known.message } })
  })
  app.setNotFoundHandler(() => {
    throw notFound('Route')
  })
  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff')
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store')
  })

  // Public routes

  app.get('/health', async () => ({ status: 'ok' }))
  app.get('/ready', async (_request, reply) => {
    const databaseOk = await storage.ping().then(
      () => true,
      () => false,
    )
    const ready = databaseOk && pool.healthy
    return reply.status(ready ? 200 : 503).send({ ready, database: databaseOk, shards: pool.healthy })
  })
  app.get('/metrics', async (_request, reply) => {
    return reply.type('text/plain; version=0.0.4').send(metrics.render(pool, services.gateway()))
  })
  app.get('/api/config', async () => ({
    loginEnabled: config.workspacePassword !== null,
    askEnabled: ask !== null,
    maxUploadBytes: config.maxUploadBytes,
    version: VERSION,
  }))
  app.post<{ Body: { name: string; password: string } }>(
    '/api/login',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        body: object({ name: { type: 'string', minLength: 1, maxLength: 100, pattern: '\\S' }, password: { type: 'string', maxLength: 1000 } }, [
          'name',
          'password',
        ]),
      },
    },
    async (request) => {
      if (config.workspacePassword === null) throw new AppError(403, 'login_disabled', 'Password login is turned off')
      if (!secretsMatch(request.body.password, config.workspacePassword)) {
        throw new AppError(401, 'wrong_password', 'Wrong password')
      }
      return auth.issueWorkspaceToken(request.body.name.trim())
    },
  )
  app.get<{ Params: { id: string } }>('/api/files/:id', async (request, reply) => {
    const file = FileStore.isId(request.params.id) ? await storage.getFile(request.params.id) : null
    if (!file) throw notFound('File')
    return reply
      .type(file.type)
      .headers({
        'content-length': file.size,
        'cache-control': 'public, max-age=31536000, immutable',
        'content-security-policy': "default-src 'none'; sandbox",
        'cross-origin-resource-policy': 'cross-origin',
      })
      .send(files.read(file.id))
  })

  // Everything below needs a credential

  await app.register(async (api) => {
    api.decorateRequest('identity')
    api.addHook('onRequest', async (request) => {
      const [scheme, credential] = (request.headers.authorization ?? '').split(' ')
      const identity = scheme?.toLowerCase() === 'bearer' ? await auth.identify(credential) : null
      if (!identity) throw unauthorized()
      request.identity = identity
    })

    const present = (document: DocumentRecord, identity: Identity) => ({
      id: document.id,
      title: document.title,
      createdAt: iso(document.createdAt),
      updatedAt: iso(document.updatedAt),
      sizeBytes: document.sizeBytes,
      status: document.status,
      access: document.sizeBytes > config.maxDocumentBytes ? 'read' : accessTo(identity, document.id),
    })
    const presentVersion = ({ documentId: _, ...version }: VersionRecord) => ({ ...version, createdAt: iso(version.createdAt) })

    /** Unknown and inaccessible documents look the same, so ids cannot be probed. */
    async function open(request: FastifyRequest<{ Params: { id: string } }>, needed: Access): Promise<DocumentRecord> {
      const access = accessTo(request.identity, request.params.id)
      const document = access ? await storage.getDocument(request.params.id) : null
      if (!document) throw notFound()
      if (needed === 'write' && access !== 'write') throw forbidden()
      return document
    }
    async function openHealthy(request: FastifyRequest<{ Params: { id: string } }>, needed: Access) {
      const document = await open(request, needed)
      if (document.status === 'quarantined') throw quarantined()
      return document
    }

    async function create(identity: Identity, input: { id?: string; title: string; state?: Uint8Array; text?: string }) {
      const id = input.id ?? randomUUID()
      if (!isDocumentId(id)) throw badRequest('Ids may have up to 128 letters, digits and the characters . _ : -')
      const allowed = input.id === undefined ? identity.admin || identity.write.includes('*') : accessTo(identity, id) === 'write'
      if (!allowed) throw forbidden()
      const document = await storage.createDocument({ ...input, id })
      if (!document) throw new AppError(409, 'conflict', 'A document with this id exists, or existed before it was deleted')
      webhooks.send('document.created', id, { title: input.title })
      ask?.documentsChanged()
      return document
    }

    api.get('/me', async ({ identity }) => ({ user: { id: identity.id, name: identity.name }, admin: identity.admin }))

    api.get<{ Querystring: { query?: string; limit: string; cursor?: string } }>(
      '/documents',
      {
        schema: {
          querystring: object({
            query: { type: 'string', maxLength: 200 },
            limit: { type: 'string', pattern: '^([1-9][0-9]?|100)$', default: '50' },
            cursor: { type: 'string', maxLength: 500 },
          }),
        },
      },
      async ({ identity, query: { query, cursor, ...rest } }) => {
        const limit = Number(rest.limit)
        const found = await storage.listDocuments({
          query: query?.trim(),
          limit: limit + 1,
          cursor: cursor ? decodeCursor(cursor) : undefined,
          patterns: identity.admin ? undefined : [...identity.write, ...identity.read],
        })
        const page = found.slice(0, limit)
        return {
          documents: page.map((document) => present(document, identity)),
          nextCursor: found.length > limit ? encodeCursor(page.at(-1)!) : null,
        }
      },
    )

    api.post<{ Body: { question: string } }>(
      '/ask',
      {
        config: { rateLimit: { ...askLimit, max: 20 } },
        schema: { body: object({ question: { type: 'string', minLength: 1, maxLength: 1000, pattern: '\\S' } }, ['question']) },
      },
      async (request, reply) => {
        if (!ask) throw askDisabled()
        return ask.answer(request.body.question.trim(), request.identity, goneSignal(reply))
      },
    )

    api.post('/contradictions', { config: { rateLimit: { ...askLimit, max: 10 } } }, async ({ identity }) => {
      if (!ask) throw askDisabled()
      return ask.relatedPassages(identity)
    })

    const passageId = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
    api.post<{ Body: { pair: [number, number] } }>(
      '/contradictions/check',
      {
        // Enough to go through everything twice.
        config: { rateLimit: { ...askLimit, max: 80 } },
        schema: { body: object({ pair: { type: 'array', items: passageId, minItems: 2, maxItems: 2, uniqueItems: true } }, ['pair']) },
      },
      async (request, reply) => {
        if (!ask) throw askDisabled()
        const contradictions = await ask.compare(request.body.pair, request.identity, goneSignal(reply))
        if (!contradictions) throw notFound('Passage')
        return { contradictions }
      },
    )

    // Bodies with content stay bytes here. Parsing a big one takes long enough to hold up everybody else.
    await api.register(async (raw) => {
      raw.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => done(null, body))
      const bytes = (body: unknown): Buffer => {
        if (Buffer.isBuffer(body)) return body
        throw badRequest('Send the body as application/json')
      }

      raw.post('/documents', async ({ identity, body }, reply) => {
        const small = bytes(body).byteLength <= SMALL_BODY_BYTES ? parseCreateRequest(bytes(body)) : undefined
        const input: NewDocument = small && !small.content ? small : await maintenance.buildDocument(bytes(body))
        const document = await create(identity, { ...input, title: input.title?.trim() || 'Untitled' })
        return reply.status(201).send(present(document, identity))
      })

      raw.put<{ Params: { id: string } }>('/documents/:id/content', async (request) => {
        const { id } = await openHealthy(request, 'write')
        await pool.edit(id, { kind: 'content', body: bytes(request.body) }, request.identity)
        return { ok: true }
      })
    })

    api.get<{ Params: { id: string } }>('/documents/:id', async (request) =>
      present(await open(request, 'read'), request.identity),
    )

    api.patch<{ Params: { id: string }; Body: { title: string } }>(
      '/documents/:id',
      { schema: { body: object({ title }, ['title']) } },
      async (request) => {
        await open(request, 'write')
        const document = await storage.renameDocument(request.params.id, request.body.title.trim() || 'Untitled')
        if (!document) throw notFound()
        ask?.documentsChanged()
        return present(document, request.identity)
      },
    )

    api.delete<{ Params: { id: string } }>('/documents/:id', async (request, reply) => {
      const { id } = await open(request, 'write')
      const orphanedFiles = await storage.deleteDocument(id)
      if (!orphanedFiles) throw notFound()
      // Editors that stay connected cannot bring it back: saving to a missing document is refused.
      await pool.remove(id).catch((error) => log.warn('Could not disconnect editors', { documentId: id, error }))
      await Promise.all(orphanedFiles.map((file) => files.delete(file)))
      webhooks.send('document.deleted', id)
      return reply.status(204).send()
    })

    api.post<{ Params: { id: string } }>('/documents/:id/duplicate', async (request, reply) => {
      const source = await openHealthy(request, 'read')
      await pool.flush(source.id)
      const copy = await create(request.identity, {
        title: `${source.title.slice(0, 290)} (copy)`,
        ...(await maintenance.state(source.id)),
      })
      await storage.shareFiles(source.id, copy.id)
      return reply.status(201).send(present(copy, request.identity))
    })

    api.get<{ Params: { id: string } }>('/documents/:id/state', async (request, reply) => {
      const { id } = await openHealthy(request, 'read')
      const state = await storage.loadState(id)
      if (!state) throw notFound()
      return reply.type('application/octet-stream').send(frameUpdates(state.updates))
    })

    api.post<{ Params: { id: string }; Querystring: { encoding: 'v1' | 'v2' }; Body: Buffer }>(
      '/documents/:id/state',
      {
        schema: { querystring: object({ encoding: { type: 'string', enum: ['v1', 'v2'], default: 'v1' } }) },
      },
      async (request) => {
        const { id } = await openHealthy(request, 'write')
        if (!Buffer.isBuffer(request.body)) throw badRequest('Send the update as application/octet-stream')
        const update = await maintenance.normalizeUpdate(request.body, request.query.encoding)
        await pool.edit(id, { kind: 'merge', update }, request.identity)
        return { ok: true }
      },
    )

    api.get<{ Params: { id: string }; Querystring: { format: 'json' | 'text' } }>(
      '/documents/:id/content',
      { schema: { querystring: object({ format: { type: 'string', enum: ['json', 'text'], default: 'json' } }) } },
      async (request, reply) => {
        const { id } = await openHealthy(request, 'read')
        await pool.flush(id)
        return sendJson(reply, await maintenance.content(id, request.query.format))
      },
    )

    api.post<{ Params: { id: string } }>('/documents/:id/release', async (request) => {
      if (!request.identity.admin) throw forbidden()
      const document = await storage.clearCrashes(request.params.id)
      if (!document) throw notFound()
      ask?.documentsChanged()
      return present(document, request.identity)
    })

    // Versions

    type VersionParams = { Params: { id: string; versionId: string } }

    api.get<{ Params: { id: string } }>('/documents/:id/versions', async (request) => {
      const { id } = await open(request, 'read')
      return { versions: (await storage.listVersions(id)).map(presentVersion) }
    })

    api.post<{ Params: { id: string }; Body: { label?: string } | null }>(
      '/documents/:id/versions',
      { schema: { body: { ...object({ label }), type: ['object', 'null'] } } },
      async (request, reply) => {
        const { id } = await openHealthy(request, 'write')
        await pool.flush(id)
        const version = await maintenance.createVersion(id, {
          label: request.body?.label?.trim() ?? null,
          author: request.identity.name,
          pinned: true,
        })
        return reply.status(201).send(presentVersion(version))
      },
    )

    api.get<VersionParams>('/documents/:id/versions/:versionId/content', async (request, reply) => {
      const { id } = await open(request, 'read')
      return sendJson(reply, await maintenance.versionContent(id, request.params.versionId))
    })

    api.patch<VersionParams & { Body: { label: string } }>(
      '/documents/:id/versions/:versionId',
      { schema: { body: object({ label }, ['label']) } },
      async (request) => {
        const { id } = await open(request, 'write')
        const version = await storage.labelVersion(id, request.params.versionId, request.body.label.trim())
        if (!version) throw notFound('Version')
        return presentVersion(version)
      },
    )

    api.delete<VersionParams>('/documents/:id/versions/:versionId', async (request, reply) => {
      const { id } = await open(request, 'write')
      if (!(await storage.deleteVersion(id, request.params.versionId))) throw notFound('Version')
      return reply.status(204).send()
    })

    api.post<VersionParams>('/documents/:id/versions/:versionId/restore', async (request) => {
      const { id } = await openHealthy(request, 'write')
      const { versionId } = request.params
      const content = await maintenance.versionContent(id, versionId)
      await pool.flush(id)
      const backup = await maintenance.createVersion(id, {
        label: 'Before restore',
        author: request.identity.name,
        pinned: true,
      })
      await pool.edit(id, { kind: 'restore', content }, request.identity, { type: 'restored', versionId })
      webhooks.send('document.restored', id, { versionId })
      return { ok: true, backupVersionId: backup.id }
    })

    // Files

    api.post<{ Params: { id: string } }>('/documents/:id/files', async (request, reply) => {
      const document = await open(request, 'write')
      const upload = await request.file()
      if (!upload || upload.fieldname !== 'file') throw badRequest('Send the image in a multipart field named "file"')
      const bytes = await upload.toBuffer()
      const type = detectImageType(bytes)
      if (!type) throw new AppError(415, 'unsupported_type', 'Only PNG, JPEG, GIF, WebP and AVIF images are supported')

      const id = await files.save(bytes)
      const file = { id, name: upload.filename.slice(0, 200), type, size: bytes.byteLength }
      try {
        await storage.addFile(document.id, file)
      } catch (error) {
        await files.delete(id)
        throw error
      }
      return reply.status(201).send({ ...file, url: `/api/files/${id}` })
    })
  }, { prefix: '/api' })

  return app
}
