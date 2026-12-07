import { OnlineProxy } from '../client'
import type { ClientOptions, FetchLike, ProxyType } from '../types'
import { defaultBody, ROUTES, type Reply } from './handlers'
import { fromCents, MockState, toCents } from './state'
import type { MockOffer, MockOptions, MockOrder, MockRequest } from './state'

/** Base URL of clients made by `mock.client()`. Never contacted: the mock answers in-process. */
export const MOCK_BASE_URL = 'https://mock.onlineproxy.invalid/api/'

/**
 * In-process fake OnlineProxy API for tests: no network, no token, no money. Time stands still unless
 * `advanceClock` moves it. It is a `fetch` implementation (`mock.transport`) that answers like the real backend;
 * `mock.client()` returns a normal `OnlineProxy` wired to it. Control helpers change stock, balance and time, queue
 * failures and expose the state.
 *
 * ```ts
 * const mock = new MockOnlineProxy({ balance: '10.00' })
 * const client = mock.client()
 * const [tariff] = await client.client.tariffs({ geoCountry: ['DE'] })
 * const proxy = await client.client.order({ filters: { geoCountry: ['DE'] }, period: 1, price: tariff!.price })
 * await client.client.rotate(proxy.rotate_ip_url!)
 * ```
 */
export class MockOnlineProxy {
  readonly #state: MockState

  /** The fake `fetch`; pass it as `fetch` when you build the client yourself. Any base URL works. */
  readonly transport: FetchLike = (input, init) => Promise.resolve(this.#handle(input, init))

  constructor(options: MockOptions = {}) {
    this.#state = new MockState(options)
  }

  /** A normal client wired to the mock. `apiKey` defaults to the mock's token; override it to test a wrong one. */
  client(options: Omit<ClientOptions, 'fetch'> = {}): OnlineProxy {
    return new OnlineProxy({ apiKey: this.#state.apiKey, baseUrl: MOCK_BASE_URL, ...options, fetch: this.transport })
  }

  /** Set the balance, USD (`'5.00'`). */
  setBalance(amount: string): void {
    const cents = toCents(amount)
    if (cents === null) throw new TypeError(`MockOnlineProxy: amount must be a decimal string, got ${String(amount)}`)
    this.#state.balance = cents
  }

  /** The balance, USD, as `client.balance()` reports it. */
  balance(): string {
    return fromCents(this.#state.balance)
  }

  /** Put an offer on sale. */
  addOffer(offer: MockOffer): void {
    this.#state.offers.push(structuredClone(offer))
  }

  /** Set the stock of the offer of `country` and `type`. Throws when there is none. */
  setStock(country: string, type: ProxyType, n: number): void {
    const offer = this.#state.offers.find((o) => o.country === country && o.type === type)
    if (!offer) throw new Error(`MockOnlineProxy: no offer ${country}/${type}`)
    offer.stock = n
  }

  /** Move the clock forward: cooldowns run down and orders expire. */
  advanceClock(seconds: number): void {
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('MockOnlineProxy: advanceClock needs seconds >= 0')
    this.#state.now += Math.floor(seconds)
  }

  /** The order ends now: it moves to `proxies({ expired: true })` and its operations answer 400. */
  expire(orderId: number): void {
    const order = this.#state.orders.get(orderId)
    if (!order) throw new Error(`MockOnlineProxy: no order ${orderId}`)
    order.stopAt = this.#state.now
  }

  /**
   * The next request (to `path` only, relative to `/api/`, e.g. `client/v1/order`, when given) answers `status`
   * with `body`. Default bodies: `{"message": …}` per status, `{message, errors: {}}` for 422; 429 adds
   * `Retry-After: 60`. `failNext(200, { error: 'WARNING_LOW_BALANCE' })` reproduces the billing quirk.
   */
  failNext(status: number, body?: unknown, { path }: { path?: string } = {}): void {
    this.#state.failures.push({ status, body, path, transport: false })
  }

  /** The next request (to `path` only, when given) fails at transport level: a non-JSON body with HTTP `status` (default 502). */
  failNextTransport({ status = 502, path }: { status?: number; path?: string } = {}): void {
    this.#state.failures.push({ status, path, transport: true })
  }

  /** Bought orders, oldest first (copies). */
  orders(): MockOrder[] {
    return structuredClone([...this.#state.orders.values()])
  }

  /** Every request received, in order. */
  get requests(): readonly MockRequest[] {
    return this.#state.requests
  }

  /** Back to the constructor's state: balance, offers, clock; no orders, logs or failures. */
  reset(): void {
    this.#state.reset()
  }

  #handle(input: string, init: RequestInit): Response {
    const url = new URL(input)
    const at = url.pathname.indexOf('/api/')
    const query: Record<string, string | string[]> = {}
    for (const [key, value] of url.searchParams) {
      const prev = query[key]
      query[key] = key.endsWith('[]') ? [...(prev === undefined ? [] : Array.isArray(prev) ? prev : [prev]), value] : value
    }
    const headers = Object.fromEntries(new Headers(init.headers))
    const req: MockRequest = {
      method: (init.method ?? 'GET').toUpperCase(),
      path: at < 0 ? url.pathname.replace(/^\//, '') : url.pathname.slice(at + 5),
      query,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      headers,
    }
    const state = this.#state
    state.requests.push(req)

    const failure = state.takeFailure(req.path)
    if (failure?.transport) return html(failure.status, 'Mock transport failure')
    if (failure) {
      const extra: Record<string, string> = failure.status === 429 ? { 'Retry-After': '60' } : {}
      return respond({ status: failure.status, json: failure.body ?? defaultBody(failure.status), headers: extra })
    }

    let known = false
    for (const route of ROUTES) {
      const match = route.pattern.exec(req.path)
      if (!match) continue
      known = true
      if (!route.methods.includes(req.method)) continue
      if (!route.public && headers.authorization !== `Bearer ${state.apiKey}`) {
        return respond({ status: 401, json: { message: 'Unauthenticated.' } })
      }
      return respond(route.handler(state, req, match.slice(1).map(Number)))
    }
    return known ? respond({ status: 405, json: { message: 'The method is not supported for this route.' } }) : html(404, 'Not Found')
  }
}

function respond({ status, json, text, headers = {} }: Reply): Response {
  if (status === 204) return new Response(null, { status, headers })
  if (text !== undefined) return new Response(text, { status, headers })
  return new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json', ...headers } })
}

function html(status: number, body: string): Response {
  return new Response(`<html><body>${status} ${body}</body></html>`, { status, headers: { 'Content-Type': 'text/html' } })
}

export type { MockOffer, MockOptions, MockOrder, MockRequest } from './state'
