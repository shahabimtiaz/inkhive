// Creates .env with random secrets. Never touches an existing file.
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const random = (bytes) => randomBytes(bytes).toString('base64url')
const password = random(12)

const content = readFileSync(new URL('.env.example', root), 'utf8')
  .replace('# Run "npm run setup" to create a .env file with random secrets.\n\n', '')
  .replace(/^JWT_SECRET=$/m, `JWT_SECRET=${random(48)}`)
  .replace(/^API_SECRET=$/m, `API_SECRET=${random(48)}`)
  .replace(/^WORKSPACE_PASSWORD=$/m, `WORKSPACE_PASSWORD=${password}`)
  .replace(/^# POSTGRES_PASSWORD=$/m, `POSTGRES_PASSWORD=${random(24)}`)

try {
  writeFileSync(new URL('.env', root), content, { flag: 'wx', mode: 0o600 })
  console.log(`Created .env\nWorkspace password for the editor: ${password}`)
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.log('.env already exists, nothing changed')
}
