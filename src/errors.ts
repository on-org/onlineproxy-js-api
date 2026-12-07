/** Base class of every error thrown by the SDK. */
export class OnlineProxyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = new.target.name
  }
}

/**
 * The API answered with an error: a non-2xx status with a JSON body, or a 2xx body that is only
 * `{"error": "..."}` (billing errors of `sale/order`, `sale/batchOrder`, `user/payment/check-balance`).
 * Branch on the class or `status`, never on `message` (it is localized).
 */
export class ApiError extends OnlineProxyError {
  /** HTTP status (`200` for the billing quirk). */
  readonly status: number
  /** Field path (dot notation, e.g. `filters.type`) → messages; `{}` unless the server sent `errors`. */
  readonly errors: Record<string, string[]>
  /** The parsed response body. */
  readonly body: unknown

  constructor(status: number, message: string, errors: Record<string, string[]> = {}, body: unknown = null) {
    super(message)
    this.status = status
    this.errors = errors
    this.body = body
  }
}

/** 401 or 403: missing or wrong token, API access disabled, IP not allowed, or someone else's resource. */
export class AuthError extends ApiError {}

/** 456: the account is banned. */
export class BannedError extends ApiError {}

/** 404: the id in the path does not exist. */
export class NotFoundError extends ApiError {}

/** 422: validation failed; see `errors`. */
export class ValidationError extends ApiError {}

/** 429: rate limit or a per-proxy cooldown. */
export class RateLimitError extends ApiError {
  /** Seconds from the `Retry-After` header; `null` when the server sent none (e.g. the subscription limit). */
  readonly retryAfter: number | null

  constructor(
    status: number,
    message: string,
    errors: Record<string, string[]> = {},
    body: unknown = null,
    retryAfter: number | null = null,
  ) {
    super(status, message, errors, body)
    this.retryAfter = retryAfter
  }
}

/** Network failure, request timeout, or a response that is not JSON where JSON was expected. */
export class TransportError extends OnlineProxyError {
  /** HTTP status, or `null` when no response arrived (network error, timeout). */
  readonly status: number | null
  /** Start of the response body (up to 500 chars), empty when none. */
  readonly body: string

  constructor(message: string, status: number | null = null, body = '') {
    super(message)
    this.status = status
    this.body = body
  }
}
