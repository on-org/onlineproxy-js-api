import { AccountApi } from './account'
import { ClientApi } from './client-api'
import {
  ApiError,
  AuthError,
  BannedError,
  NotFoundError,
  RateLimitError,
  TransportError,
  ValidationError,
} from './errors'
import { OrdersApi } from './orders'
import { SaleApi } from './sale'
import type { ClientOptions, FetchLike, VpnConfig } from './types'

export const DEFAULT_BASE_URL = 'https://onlineproxy.io/api/'
/** Package version, sent in `User-Agent: onlineproxy-js-api/<VERSION>`. */
export const VERSION = '2.0.0'
const DEFAULT_TIMEOUT = 30_000
const BODY_EXCERPT = 500

export type QueryScalar = string | number | boolean | null | undefined
/** A query value: scalars, lists (`key[]=a&key[]=b`) and nested objects (`key[sub]=v`). */
export type QueryValue = QueryScalar | ReadonlyArray<string | number> | { readonly [key: string]: QueryValue }

export type Method = 'GET' | 'POST' | 'PUT'

export interface RequestOptions {
  /** Query parameters. `undefined`/`null`/empty are omitted, booleans become `1`/`0`, arrays use brackets. */
  query?: Record<string, QueryValue>
  /** JSON body. */
  body?: unknown
  /** Send the bearer token. Default `true`. */
  auth?: boolean
}

/** The one request function the sections call. `path` is relative to `baseUrl` (`client/v1/balance`, `v1/sale/pools`). */
export type RequestFn = <T>(method: Method, path: string, options?: RequestOptions) => Promise<T>
/** Same, for a file answer (`vpn-config`). */
export type DownloadFn = (path: string) => Promise<VpnConfig>

/**
 * OnlineProxy API client.
 *
 * ```ts
 * const client = new OnlineProxy({ apiKey: process.env.ONLINEPROXY_KEY })
 * const { balance } = await client.client.balance()
 * ```
 */
export class OnlineProxy {
  /** Client API (`client/v1`): balance, tariffs, buying one proxy, managing proxies, rotation. */
  readonly client: ClientApi
  /** Catalog and purchases (`v1/sale`, `v1/deferred-orders`). */
  readonly sale: SaleApi
  /** Bought orders (`v1/orders`, `v1/proxy-recoveries`). */
  readonly orders: OrdersApi
  /** Balances and configuration (`v1/user`, `v1/config`). */
  readonly account: AccountApi

  readonly #apiKey: string | undefined
  readonly #baseUrl: string
  readonly #lang: string | undefined
  readonly #timeout: number
  readonly #fetch: FetchLike

  constructor(options: ClientOptions = {}) {
    this.#apiKey = options.apiKey || undefined
    const base = options.baseUrl ?? DEFAULT_BASE_URL
    this.#baseUrl = base.endsWith('/') ? base : `${base}/`
    this.#lang = options.lang || undefined
    this.#timeout = options.timeout ?? DEFAULT_TIMEOUT
    if (!options.fetch && typeof globalThis.fetch !== 'function') {
      throw new TypeError('No fetch implementation: use Node >= 18 or pass options.fetch')
    }
    // Wrapped: the global fetch called as a method of another object throws "Illegal invocation" in browsers.
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))

    const request: RequestFn = (method, path, opts) => this.#json(method, path, opts)
    const download: DownloadFn = (path) => this.#download(path)
    this.client = new ClientApi(request)
    this.sale = new SaleApi(request)
    this.orders = new OrdersApi(request, download)
    this.account = new AccountApi(request)
  }

  async #json<T>(method: Method, path: string, options: RequestOptions = {}): Promise<T> {
    const { status, headers, bytes } = await this.#send(method, path, options)
    const text = new TextDecoder().decode(bytes)
    if (status === 204) return undefined as T
    const data = parseJson(status, text)
    if (status < 200 || status >= 300) throw toApiError(status, headers, data)
    // Billing quirk: HTTP 200 {"error": "Payment not found!"} instead of an error status.
    if (isObject(data) && typeof data.error === 'string' && Object.keys(data).every((k) => k === 'error' || k === 'message')) {
      throw new ApiError(status, data.error, {}, data)
    }
    return data as T
  }

  async #download(path: string): Promise<VpnConfig> {
    const { status, headers, bytes } = await this.#send('GET', path, {})
    if (status < 200 || status >= 300) {
      throw toApiError(status, headers, parseJson(status, new TextDecoder().decode(bytes)))
    }
    const disposition = headers.get('content-disposition') ?? ''
    const filename = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)?.[1] ?? null
    const contentType = (headers.get('content-type') ?? 'application/octet-stream').split(';')[0]!.trim()
    return { contentType, filename, bytes }
  }

  async #send(method: Method, path: string, { query = {}, body, auth = true }: RequestOptions) {
    const url = new URL(path, this.#baseUrl)
    const params: Array<[string, string]> = []
    for (const [key, value] of Object.entries({ ...query, lang: this.#lang })) encodeQuery(key, value, params)
    for (const [key, value] of params) url.searchParams.append(key, value)

    const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': `onlineproxy-js-api/${VERSION}` }
    if (auth && this.#apiKey) headers.Authorization = `Bearer ${this.#apiKey}`
    const init: RequestInit = { method, headers }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }

    const controller = new AbortController()
    init.signal = controller.signal
    const timer = setTimeout(() => controller.abort(), this.#timeout)
    try {
      const response = await this.#fetch(url.toString(), init)
      const bytes = new Uint8Array(await response.arrayBuffer())
      return { status: response.status, headers: response.headers, bytes }
    } catch (error) {
      if (controller.signal.aborted) throw new TransportError(`Request timed out after ${this.#timeout} ms`)
      throw new TransportError(`Network error: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      clearTimeout(timer)
    }
  }
}

function parseJson(status: number, text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new TransportError(`HTTP ${status}: response is not JSON`, status, text.slice(0, BODY_EXCERPT))
  }
}

/** Non-2xx JSON answer → the error class of its status. */
function toApiError(status: number, headers: Headers, data: unknown): ApiError {
  const body = isObject(data) ? data : {}
  const message = typeof body.message === 'string' && body.message !== '' ? body.message : reason(status)
  const errors = isObject(body.errors) ? (body.errors as Record<string, string[]>) : {}
  if (status === 401 || status === 403) return new AuthError(status, message, errors, data)
  if (status === 456) return new BannedError(status, message, errors, data)
  if (status === 404) return new NotFoundError(status, message, errors, data)
  if (status === 422) return new ValidationError(status, message, errors, data)
  if (status === 429) {
    const header = headers.get('retry-after')
    const seconds = header !== null && /^\d+$/.test(header.trim()) ? Number(header) : null
    return new RateLimitError(status, message, errors, data, seconds)
  }
  return new ApiError(status, message, errors, data)
}

const REASONS: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  456: 'Banned',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
}

const reason = (status: number): string => REASONS[status] ?? `HTTP ${status}`

/** Appends `key=value` pairs: booleans `1`/`0`, lists `key[]`, objects `key[sub]`; empty values are omitted. */
function encodeQuery(key: string, value: QueryValue, out: Array<[string, string]>): void {
  if (value === undefined || value === null || value === '') return
  if (typeof value === 'boolean') out.push([key, value ? '1' : '0'])
  else if (Array.isArray(value)) for (const item of value) out.push([`${key}[]`, String(item)])
  else if (typeof value === 'object') for (const [sub, v] of Object.entries(value)) encodeQuery(`${key}[${sub}]`, v as QueryValue, out)
  else out.push([key, String(value)])
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
