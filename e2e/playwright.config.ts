import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { defineConfig } from '@playwright/test'

const root = path.join(import.meta.dirname, '..')
// The config is loaded again in every worker process, which must see the same values.
process.env.E2E_API_SECRET ??= randomBytes(32).toString('hex')
process.env.E2E_JWT_SECRET ??= randomBytes(32).toString('hex')
process.env.E2E_DATA_DIR ??= mkdtempSync(path.join(tmpdir(), 'inkhive-e2e-'))

// Written out here, because Windows and Unix shells read variables differently.
const webBuild = path.join(process.env.E2E_DATA_DIR, 'web')

export default defineConfig({
  testDir: '.',
  outputDir: './test-results',
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 45_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: 'http://localhost:5183', trace: 'retain-on-failure' },
  webServer: [
    {
      command: 'node --disable-warning=ExperimentalWarning src/main.ts',
      cwd: path.join(root, 'apps/server'),
      url: 'http://localhost:8183/ready',
      env: {
        PORT: '8183',
        DATA_DIR: process.env.E2E_DATA_DIR,
        JWT_SECRET: process.env.E2E_JWT_SECRET,
        API_SECRET: process.env.E2E_API_SECRET,
        WORKSPACE_PASSWORD: 'e2e-password',
        // Lets a test choose its address, so that the login limit is not shared by all of them.
        TRUST_PROXY: '1',
      },
    },
    {
      // The real build, in a folder of its own, so a running dev server is not in the way.
      command: `npx vite build --outDir "${webBuild}" && npx vite preview --outDir "${webBuild}" --port 5183 --strictPort`,
      cwd: path.join(root, 'apps/web'),
      url: 'http://localhost:5183',
      env: { INKHIVE_SERVER: 'http://localhost:8183' },
      timeout: 120_000,
    },
  ],
})
