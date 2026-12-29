import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const FILE_ID = /^[A-Za-z0-9_-]{32}$/

/** Looks at the bytes: names and content types sent by clients cannot be trusted. SVG is left out because it can run scripts. */
export function detectImageType(bytes: Buffer): string | null {
  const ascii = (start: number, end: number) => bytes.toString('latin1', start, end)
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png'
  if (ascii(0, 3) === '\xff\xd8\xff') return 'image/jpeg'
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))) return 'image/avif'
  return null
}

/** Uploaded files on disk, named by their unguessable id. */
export class FileStore {
  readonly #directory: string

  constructor(dataDir: string) {
    this.#directory = path.join(dataDir, 'files')
  }

  async init(): Promise<void> {
    await mkdir(this.#directory, { recursive: true })
  }

  static isId(id: string): boolean {
    return FILE_ID.test(id)
  }

  async save(bytes: Buffer): Promise<string> {
    const id = randomBytes(24).toString('base64url')
    const temporary = path.join(this.#directory, `${id}.tmp`)
    await writeFile(temporary, bytes, { flush: true })
    await rename(temporary, path.join(this.#directory, id))
    return id
  }

  read(id: string) {
    return createReadStream(path.join(this.#directory, id))
  }

  async delete(id: string): Promise<void> {
    await rm(path.join(this.#directory, id), { force: true })
  }
}
