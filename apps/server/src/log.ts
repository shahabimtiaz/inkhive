type Fields = Record<string, unknown>

let silent = false

export function silenceLogs(value: boolean): void {
  silent = value
}

function write(level: 'info' | 'warn' | 'error', message: string, fields: Fields = {}): void {
  if (silent) return
  const { error, ...rest } = fields
  const detail = error instanceof Error ? { error: error.message, stack: error.stack } : error === undefined ? {} : { error }
  const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...rest, ...detail })
  ;(level === 'error' ? process.stderr : process.stdout).write(line + '\n')
}

export const log = {
  info: (message: string, fields?: Fields) => write('info', message, fields),
  warn: (message: string, fields?: Fields) => write('warn', message, fields),
  error: (message: string, fields?: Fields) => write('error', message, fields),
}
