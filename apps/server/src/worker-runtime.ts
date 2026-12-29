import { parentPort } from 'node:worker_threads'
import { type HostMessage, toRemoteError, type WorkerReply } from './worker-host.ts'

if (!parentPort) throw new Error('This module only runs in a worker thread')
const port = parentPort

export function emit(message: object, transfer: ArrayBuffer[] = []): void {
  port.postMessage(message, transfer)
}

type Handlers = Record<string, (...args: never[]) => unknown>

/** Answers calls from the WorkerHost and passes every other message on. */
export function serve<Message extends { type: string }>(handlers: Handlers, onMessage?: (message: Message) => void): void {
  const reply = (message: WorkerReply) => port.postMessage(message)
  port.on('message', async (message: HostMessage | Message) => {
    if (message.type === 'ping') return reply({ type: 'pong' })
    if (message.type !== 'call') return onMessage?.(message as Message)
    const { id, method, args } = message as Extract<HostMessage, { type: 'call' }>
    try {
      reply({ type: 'result', id, value: await handlers[method]!(...(args as never[])) })
    } catch (error) {
      reply({ type: 'failure', id, error: toRemoteError(error) })
    }
  })
  reply({ type: 'ready' })
}
