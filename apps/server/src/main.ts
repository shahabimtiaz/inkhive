import { startApp } from './app.ts'
import { loadConfig } from './config.ts'
import { log } from './log.ts'

try {
  const app = await startApp(loadConfig())
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, async () => {
      log.info('Saving and shutting down', { signal })
      await app.close()
      process.exit(0)
    })
  }
} catch (error) {
  log.error('Could not start', { error })
  process.exit(1)
}
