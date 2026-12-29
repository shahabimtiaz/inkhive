import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, useServer } from './fixtures.ts'

const apps = path.join(import.meta.dirname, '../apps')

export interface OwnServer {
  dataDir: string
  stop(): Promise<void>
}

/** Starts a server and an editor for one test file, which then talks to this server. */
export async function startOwnServer(ports: { server: number; editor: number }, settings: Record<string, string> = {}): Promise<OwnServer> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'inkhive-e2e-own-'))
  const [server, editor] = [`http://localhost:${ports.server}`, `http://localhost:${ports.editor}`]
  const processes: ChildProcess[] = []
  const start = (cwd: string, args: string[], env: NodeJS.ProcessEnv) =>
    processes.push(spawn(process.execPath, args, { cwd: path.join(apps, cwd), env: { ...process.env, ...env }, stdio: 'ignore' }))
  start('server', ['--disable-warning=ExperimentalWarning', 'src/main.ts'], {
    PORT: String(ports.server),
    DATA_DIR: dataDir,
    JWT_SECRET: process.env.E2E_JWT_SECRET,
    API_SECRET: process.env.E2E_API_SECRET,
    ...settings,
  })
  // The editor was built for the other tests. Vite has to be told that a second preview is no mistake.
  const vite = path.join(import.meta.dirname, '../node_modules/vite/bin/vite.js')
  const preview = ['preview', '--outDir', `${process.env.E2E_DATA_DIR}/web`, '--port', String(ports.editor), '--strictPort', '--bypass-lock']
  start('web', [vite, ...preview], { INKHIVE_SERVER: server })

  const answers = (url: string) => fetch(url).then((response) => response.ok, () => false)
  await expect.poll(async () => (await answers(`${server}/ready`)) && (await answers(editor)), { timeout: 30_000 }).toBe(true)
  useServer(server)
  return {
    dataDir,
    stop: async () => {
      // The next test file may run in the same process.
      useServer()
      const running = processes.filter((child) => child.exitCode === null && child.signalCode === null)
      await Promise.all(running.map((child) => new Promise((resolve) => (child.once('exit', resolve), child.kill()))))
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}
