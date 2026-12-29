import Anthropic from '@anthropic-ai/sdk'
import type { AnswerModel } from '../config.ts'
import { isObject } from '../content/prosemirror.ts'
import type { PassageRecord } from '../storage/storage.ts'
import { postJson, ProviderError, withoutKey } from './provider.ts'

export interface ModelTask {
  /** A short name for the format, which some servers want to have. */
  name: string
  instructions: string
  prompt: string
  /** JSON schema of the reply. */
  schema: object
}

const MAX_TOKENS = 16_000

export const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
export const list = (items: object) => ({ type: 'array', items })

/** Keeps text in a document from looking like the end of its passage. */
export const contain = (text: string) => text.replace(/<(?=\s*\/?\s*(?:passage|question))/gi, '‹')
const attribute = (text: string) => contain(text).replaceAll('"', "'")

/** Passages are numbered from 1 in the order given. */
export const passageTags = (passages: PassageRecord[]): string =>
  passages
    .map(
      ({ title, section, text }, index) =>
        `<passage number="${index + 1}" document="${attribute(title)}" section="${attribute(section)}">\n${contain(text)}\n</passage>`,
    )
    .join('\n\n')

/** Hands a task to the model and returns the JSON object it replies with. What is in it is not checked yet. */
export async function runTask(config: AnswerModel, task: ModelTask, signal: AbortSignal): Promise<Record<string, unknown>> {
  return parseReply(await (config.provider === 'anthropic' ? askClaude(config, task, signal) : askCompatible(config, task, signal)))
}

/** Accepts JSON with other text around it. */
export function parseReply(reply: string): Record<string, unknown> {
  let value: unknown
  try {
    value = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1))
  } catch {
    // Reported below.
  }
  if (!isObject(value)) throw wrongFormat()
  return value
}

export const wrongFormat = () => new ProviderError('The model did not answer in the requested format')

/** These may decline a harmless question by mistake, and can then hand it to another Claude model by themselves. */
const HAS_FALLBACK = /^claude-(fable-5|opus-5|sonnet-5-[56])/

async function askClaude(config: AnswerModel, task: ModelTask, signal: AbortSignal): Promise<string> {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    // Only what is configured for Inkhive counts, not what else the machine may have set for Claude.
    authToken: null,
    maxRetries: 1,
  })
  const request = () =>
    client.beta.messages.create(
      {
        model: config.model,
        max_tokens: MAX_TOKENS,
        system: task.instructions,
        messages: [{ role: 'user', content: task.prompt }],
        output_config: { format: { type: 'json_schema', schema: task.schema as Record<string, unknown> } },
        ...(HAS_FALLBACK.test(config.model) && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }),
      },
      { signal },
    )
  try {
    let message = await request()
    // The model lost its way in the format. The same request usually works the second time.
    if (message.stop_reason === 'schema_enforcement_failed') message = await request()
    if (message.stop_reason !== 'end_turn') throw new ProviderError(`The model stopped early: ${message.stop_reason}`)
    return message.content.findLast((block) => block.type === 'text')?.text ?? ''
  } catch (error) {
    if (!(error instanceof Anthropic.APIError)) throw error
    throw new ProviderError(withoutKey(error.message, config.apiKey), error.status ?? null)
  }
}

async function askCompatible(config: AnswerModel, task: ModelTask, signal: AbortSignal): Promise<string> {
  const request = (format: object) =>
    postJson(
      config,
      '/chat/completions',
      {
        model: config.model,
        messages: [
          { role: 'system', content: task.instructions },
          { role: 'user', content: task.prompt },
        ],
        ...format,
      },
      signal,
    )
  const body = await request({
    response_format: { type: 'json_schema', json_schema: { name: task.name, strict: true, schema: task.schema } },
  }).catch((error: unknown) => {
    // Not every server can enforce a format. The instructions describe it too.
    if (error instanceof ProviderError && error.refusedInput) return request({})
    throw error
  })
  const choice: unknown = isObject(body) && Array.isArray(body.choices) ? body.choices[0] : null
  const message = isObject(choice) && isObject(choice.message) ? choice.message : {}
  if (typeof message.content !== 'string') throw new ProviderError('The model returned no text')
  return message.content
}
