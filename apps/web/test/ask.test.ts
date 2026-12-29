import { describe, expect, it, vi } from 'vitest'
import { createAsk } from '../src/api/ask'
import { ApiError } from '../src/api/client'
import type { Answer, ServerConfig } from '../src/api/types'

const answerWith = (text: string): Answer => ({
  statements: [{ text, sources: [1] }],
  sources: [{ number: 1, documentId: 'a', title: 'A', section: '', quote: text }],
  upToDate: true,
})

const setup = () => {
  const requests: {
    question: string
    signal: AbortSignal
    answer: (answer: Answer) => void
    fail: (error: unknown) => void
  }[] = []
  const config = vi.fn(async () => ({ askEnabled: true }) as ServerConfig)
  const ask = createAsk({
    config,
    ask: (question, signal) =>
      new Promise((answer, fail) => requests.push({ question, signal: signal!, answer, fail })),
  })
  return { ask, config, requests }
}
const settle = () => new Promise(resolve => setTimeout(resolve))

describe('asking', () => {
  it('goes from the question to the answer', async () => {
    const { ask, requests } = setup()
    void ask.ask('  why? ')
    expect(ask.get()).toMatchObject({ status: 'loading', asked: 'why?', answer: null })
    expect(requests[0]!.question).toBe('why?')
    requests[0]!.answer(answerWith('because'))
    await settle()
    expect(ask.get()).toMatchObject({ status: 'ready', answer: answerWith('because') })
  })

  it('sends nothing without a question', () => {
    const { ask, requests } = setup()
    void ask.ask('  \n')
    expect(requests).toHaveLength(0)
    expect(ask.get().status).toBe('idle')
  })

  it('never shows the answer to an earlier question', async () => {
    const { ask, requests } = setup()
    void ask.ask('first')
    void ask.ask('second')
    expect(requests[0]!.signal.aborted).toBe(true)
    requests[1]!.answer(answerWith('two'))
    await settle()
    requests[0]!.answer(answerWith('one'))
    await settle()
    expect(ask.get()).toMatchObject({ asked: 'second', answer: answerWith('two') })
  })

  it('says why there is no answer, and forgets it with the next question', async () => {
    const { ask, requests } = setup()
    void ask.ask('why?')
    requests[0]!.fail(new ApiError(503, 'unavailable', 'The model is busy.'))
    await settle()
    expect(ask.get()).toMatchObject({ status: 'error', error: 'The model is busy.' })
    void ask.ask('why?')
    expect(ask.get()).toMatchObject({ status: 'loading', error: null })
    requests[1]!.fail(new TypeError('Failed to fetch'))
    await settle()
    expect(ask.get().error).toBe('The server can’t be reached.')
  })

  it('stops the request when it is cancelled', async () => {
    const { ask, requests } = setup()
    void ask.ask('why?')
    ask.cancel()
    expect(requests[0]!.signal.aborted).toBe(true)
    requests[0]!.fail(new DOMException('Aborted', 'AbortError'))
    await settle()
    expect(ask.get()).toMatchObject({ status: 'idle', error: null })
  })

  it('leaves nothing behind for the next person', async () => {
    const { ask, requests } = setup()
    await ask.checkEnabled()
    ask.open()
    ask.write('and the next one')
    void ask.ask('secret?')
    ask.reset()
    requests[0]!.answer(answerWith('secret'))
    await settle()
    expect(ask.get()).toEqual({
      isEnabled: true,
      isOpen: false,
      draft: '',
      asked: '',
      status: 'idle',
      answer: null,
      error: null,
    })
  })

  it('is offered only when the server says so', async () => {
    const { ask, config } = setup()
    expect(ask.get().isEnabled).toBe(false)
    // A server from before this existed.
    config.mockResolvedValueOnce({ loginEnabled: true } as ServerConfig)
    await ask.checkEnabled()
    expect(ask.get().isEnabled).toBe(false)
    await ask.checkEnabled()
    expect(ask.get().isEnabled).toBe(true)
    config.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await ask.checkEnabled()
    expect(ask.get().isEnabled).toBe(true)
  })
})
