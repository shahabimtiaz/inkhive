import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

/** Stands in for the AI models: knows a few synonyms, and says whatever a test wants to hear. */

const MEANINGS = [
  ['holiday', 'holidays', 'vacation', 'leave'],
  ['money', 'refund', 'refunds', 'reimburse', 'cash'],
  ['car', 'vehicle', 'automobile'],
  ['computer', 'laptop', 'notebook'],
]

export interface ModelRequest {
  path: string
  headers: IncomingMessage['headers']
  body: any
}

export interface PromptPassage {
  number: number
  document: string
  section: string
  text: string
}

export interface FakeReply {
  status?: number
  /** Sent as it is, instead of an answer. */
  raw?: string
  statements?: { text: string; quotes: { passage: number; quote: string }[] }[]
  contradictions?: { first: string; second: string; bothCanBeTrue?: boolean; explanation: string }[]
  delayMs?: number
}

export interface FakeModels {
  url: string
  requests: ModelRequest[]
  /** What the answer model says. The default quotes the first line of the best passage. */
  reply: (question: string, passages: PromptPassage[], request: ModelRequest) => FakeReply | Promise<FakeReply>
  /** What it says about two passages. The default sees no contradiction. */
  compare: (passages: PromptPassage[]) => FakeReply | Promise<FakeReply>
  /** Status of the embedding model for these texts, 200 when all is well. */
  embeddingStatus: (texts: string[]) => number
  embedded(): string[]
  close(): Promise<void>
}

export const firstLine: FakeModels['reply'] = (_question, passages) => {
  const passage = passages[0]!
  return { statements: [{ text: `According to ${passage.document}.`, quotes: [{ passage: 1, quote: passage.text.split('\n').at(-1)! }] }] }
}

export const agree: FakeModels['compare'] = () => ({ contradictions: [] })

/** Sees a contradiction between two sentences wherever both are given. */
export const contradicting =
  (one: string, other: string, explanation: string): FakeModels['compare'] =>
  (passages) => {
    const [first, second] = passages.map(({ text }) => [one, other].find((sentence) => text.includes(sentence)))
    return { contradictions: first && second && first !== second ? [{ first, second, bothCanBeTrue: false, explanation }] : [] }
  }

const vectorOf = (text: string) => {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? []
  // The last number keeps texts without any known word from having no direction at all.
  return [...MEANINGS.map((group) => words.filter((word) => group.includes(word)).length), 0.1]
}

const parsePrompt = (prompt: string) => ({
  question: /<question>\n([\s\S]*)\n<\/question>/.exec(prompt)?.[1] ?? '',
  passages: [...prompt.matchAll(/<passage number="(\d+)" document="(.*?)" section="(.*?)">\n([\s\S]*?)\n<\/passage>/g)].map(
    ([, number, document, section, text]) => ({ number: Number(number), document: document!, section: section!, text: text! }),
  ),
})

export async function startFakeModels(port = 0): Promise<FakeModels> {
  const requests: ModelRequest[] = []
  const models: FakeModels = {
    url: '',
    requests,
    reply: firstLine,
    compare: agree,
    embeddingStatus: () => 200,
    embedded: () => requests.filter((request) => request.path === '/v1/embeddings').flatMap((request) => request.body.input),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const received: ModelRequest = { path: request.url!.split('?')[0]!, headers: request.headers, body: JSON.parse(text) }
    requests.push(received)
    const send = (status: number, body: unknown) =>
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    const fail = (status: number) => send(status, { error: { type: 'error', message: `Refused, key ${request.headers.authorization}` } })

    if (received.path === '/v1/embeddings') {
      const texts: string[] = received.body.input
      const status = models.embeddingStatus(texts)
      if (status !== 200) return fail(status)
      return send(200, { data: texts.map((input, index) => ({ index, embedding: vectorOf(input) })).reverse() })
    }
    const prompt: string = received.body.messages.at(-1).content
    const { question, passages } = parsePrompt(prompt)
    const isComparison = !prompt.includes('<question>')
    const reply = await (isComparison ? models.compare(passages) : models.reply(question, passages, received))
    const { status = 200, raw, statements = [], contradictions = [], delayMs = 0 } = reply
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs))
    if (status !== 200) return fail(status)
    const content = raw ?? JSON.stringify(isComparison ? { contradictions } : { statements })
    if (received.path === '/v1/chat/completions') {
      return send(200, { choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] })
    }
    send(200, {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: received.body.model,
      content: [{ type: 'thinking', thinking: '', signature: '' }, { type: 'text', text: content }],
      stop_reason: raw === 'refusal' ? 'refusal' : 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    })
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  models.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return models
}
