import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { jwtVerify, SignJWT } from 'jose'

export type Access = 'write' | 'read'

export interface Identity {
  id: string
  name: string
  admin: boolean
  write: string[]
  read: string[]
  /** Unix time in seconds. */
  expiresAt: number | null
}

const matches = (patterns: string[], id: string) =>
  patterns.some((pattern) => (pattern.endsWith('*') ? id.startsWith(pattern.slice(0, -1)) : pattern === id))

export function accessTo(identity: Identity, documentId: string): Access | null {
  if (identity.admin) return 'write'
  if (matches(identity.read, documentId)) return 'read'
  return matches(identity.write, documentId) ? 'write' : null
}

export function secretsMatch(given: string, expected: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(given), digest(expected))
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []

export class Authenticator {
  readonly #jwtKey: Uint8Array
  readonly #apiSecret: string | null

  constructor(options: { jwtSecret: string; apiSecret: string | null }) {
    this.#jwtKey = new TextEncoder().encode(options.jwtSecret)
    this.#apiSecret = options.apiSecret
  }

  /** Returns null for anything that is not a valid credential. */
  async identify(credential: string | undefined): Promise<Identity | null> {
    if (!credential) return null
    if (this.#apiSecret && secretsMatch(credential, this.#apiSecret)) {
      return { id: 'api', name: 'API', admin: true, write: [], read: [], expiresAt: null }
    }
    try {
      const { payload } = await jwtVerify(credential, this.#jwtKey, { algorithms: ['HS256'], requiredClaims: ['sub'] })
      if (typeof payload.sub !== 'string' || !payload.sub) return null
      return {
        id: payload.sub,
        name: typeof payload.name === 'string' && payload.name ? payload.name.slice(0, 100) : payload.sub,
        admin: false,
        write: stringList(payload.allowedDocumentNames),
        read: stringList(payload.readonlyDocumentNames),
        expiresAt: payload.exp ?? null,
      }
    } catch {
      return null
    }
  }

  async issueWorkspaceToken(name: string): Promise<{ token: string; user: { id: string; name: string } }> {
    const user = { id: randomUUID(), name }
    const token = await new SignJWT({ name, allowedDocumentNames: ['*'] })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime('7d')
      .sign(this.#jwtKey)
    return { token, user }
  }
}
