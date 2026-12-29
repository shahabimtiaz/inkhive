/** An error whose code and message are safe to show to API clients. */
export class AppError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export const notFound = (what = 'Document') => new AppError(404, 'not_found', `${what} not found`)
export const forbidden = () => new AppError(403, 'forbidden', 'You do not have access to this')
export const unauthorized = () => new AppError(401, 'unauthorized', 'A valid token is required')
export const badRequest = (message: string) => new AppError(400, 'bad_request', message)
export const unavailable = (message: string) => new AppError(503, 'unavailable', message)
export const quarantined = () =>
  new AppError(423, 'quarantined', 'This document repeatedly crashed the server while loading and was set aside')
