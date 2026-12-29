import { decodeStateFrames } from '../collab/state-frames'
import type {
  Answer,
  Contradiction,
  Doc,
  DocumentJson,
  DocumentPage,
  RelatedPassages,
  ServerConfig,
  UploadedFile,
  User,
  Version,
} from './types'

/** The server answered, and the answer was an error. A failed connection throws something else. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export interface ApiOptions {
  getToken: () => string | null
  /** Called when a request made with a token is refused with 401. */
  onUnauthorized: () => void
}

interface RequestOptions {
  method?: string
  json?: unknown
  body?: BodyInit
  signal?: AbortSignal
}

const errorFrom = async (response: Response): Promise<ApiError> => {
  const body: unknown = await response.json().catch(() => null)
  const error = (body as { error?: { code?: string; message?: string } } | null)?.error
  return new ApiError(
    response.status,
    error?.code ?? 'unexpected_response',
    error?.message ?? `The server answered with status ${response.status}.`,
  )
}

export const createApi = ({ getToken, onUnauthorized }: ApiOptions) => {
  const request = async (path: string, options: RequestOptions = {}): Promise<Response> => {
    const headers = new Headers()
    const token = getToken()
    if (token) headers.set('Authorization', `Bearer ${token}`)
    if (options.json !== undefined) headers.set('Content-Type', 'application/json')

    const response = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.json === undefined ? options.body : JSON.stringify(options.json),
      signal: options.signal,
    })
    if (response.ok) return response
    // A stale answer must not log out somebody who signed in again in the meantime.
    if (response.status === 401 && token && token === getToken()) onUnauthorized()
    throw await errorFrom(response)
  }

  const json = async <T>(path: string, options?: RequestOptions): Promise<T> =>
    (await request(path, options)).json() as Promise<T>

  const documentPath = (id: string, rest = '') => `/documents/${encodeURIComponent(id)}${rest}`
  const versionPath = (id: string, versionId: string, rest = '') =>
    documentPath(id, `/versions/${encodeURIComponent(versionId)}${rest}`)

  return {
    config: () => json<ServerConfig>('/config'),
    login: (name: string, password: string) =>
      json<{ token: string; user: User }>('/login', { method: 'POST', json: { name, password } }),
    me: () => json<{ user: User; admin: boolean }>('/me'),

    listDocuments: (query: string, cursor: string | null, signal?: AbortSignal) => {
      const params = new URLSearchParams({ limit: '50' })
      if (query) params.set('query', query)
      if (cursor) params.set('cursor', cursor)
      return json<DocumentPage>(`/documents?${params}`, { signal })
    },
    ask: (question: string, signal?: AbortSignal) =>
      json<Answer>('/ask', { method: 'POST', json: { question }, signal }),
    relatedPassages: (signal?: AbortSignal) =>
      json<RelatedPassages>('/contradictions', { method: 'POST', signal }),
    checkPassages: async (pair: [number, number], signal?: AbortSignal) =>
      (
        await json<{ contradictions: Contradiction[] }>('/contradictions/check', {
          method: 'POST',
          json: { pair },
          signal,
        })
      ).contradictions,
    createDocument: (input: { title?: string; content?: DocumentJson }) =>
      json<Doc>('/documents', { method: 'POST', json: input }),
    getDocument: (id: string, signal?: AbortSignal) => json<Doc>(documentPath(id), { signal }),
    renameDocument: (id: string, title: string) =>
      json<Doc>(documentPath(id), { method: 'PATCH', json: { title } }),
    deleteDocument: async (id: string) => {
      await request(documentPath(id), { method: 'DELETE' })
    },
    duplicateDocument: (id: string) =>
      json<Doc>(documentPath(id, '/duplicate'), { method: 'POST' }),
    getState: async (id: string, signal?: AbortSignal): Promise<Uint8Array[]> => {
      const response = await request(documentPath(id, '/state'), { signal })
      return decodeStateFrames(new Uint8Array(await response.arrayBuffer()))
    },

    listVersions: async (id: string, signal?: AbortSignal) =>
      (await json<{ versions: Version[] }>(documentPath(id, '/versions'), { signal })).versions,
    createVersion: (id: string, label: string) =>
      json<Version>(documentPath(id, '/versions'), {
        method: 'POST',
        json: label ? { label } : {},
      }),
    versionContent: async (id: string, versionId: string, signal?: AbortSignal) =>
      (await json<{ content: DocumentJson }>(versionPath(id, versionId, '/content'), { signal }))
        .content,
    renameVersion: (id: string, versionId: string, label: string) =>
      json<Version>(versionPath(id, versionId), { method: 'PATCH', json: { label } }),
    restoreVersion: (id: string, versionId: string) =>
      json<{ ok: true; backupVersionId: string }>(versionPath(id, versionId, '/restore'), {
        method: 'POST',
      }),
    deleteVersion: async (id: string, versionId: string) => {
      await request(versionPath(id, versionId), { method: 'DELETE' })
    },

    uploadFile: (id: string, file: File, signal?: AbortSignal) => {
      const body = new FormData()
      body.append('file', file)
      return json<UploadedFile>(documentPath(id, '/files'), { method: 'POST', body, signal })
    },
  }
}

export type Api = ReturnType<typeof createApi>

export const errorMessage = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'The server can’t be reached.'
