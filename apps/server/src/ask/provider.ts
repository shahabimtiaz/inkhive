/** A model could not be reached or did not do what was asked. The message is for the log, not for people. */
export class ProviderError extends Error {
  readonly status: number | null

  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }

  /** The request itself was refused, so sending it again changes nothing. */
  get refusedInput(): boolean {
    return this.status === 400 || this.status === 413 || this.status === 422
  }
}

/** Calls a server that speaks the format of OpenAI, which most local model servers do too. */
export async function postJson(
  target: { baseUrl: string; apiKey: string | null },
  path: string,
  body: object,
  signal: AbortSignal,
): Promise<unknown> {
  let response: Response
  let text: string
  try {
    response = await fetch(target.baseUrl + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(target.apiKey && { authorization: `Bearer ${target.apiKey}` }),
      },
      body: JSON.stringify(body),
      // Text and key must not follow a redirect to somewhere else.
      redirect: 'error',
      signal,
    })
    text = await response.text()
  } catch (error) {
    const { cause, message } = error as Error
    throw new ProviderError(cause instanceof Error ? cause.message : message)
  }
  if (!response.ok) throw new ProviderError(`HTTP ${response.status}: ${withoutKey(text, target.apiKey)}`, response.status)
  try {
    return JSON.parse(text)
  } catch {
    throw new ProviderError('The answer is not JSON')
  }
}

export const withoutKey = (message: string, key: string | null) =>
  (key ? message.replaceAll(key, '[key]') : message).slice(0, 300)
