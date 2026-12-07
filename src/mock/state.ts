/**
 * State of the mock backend. `MockState` is the single owner of everything the fake API remembers: balance,
 * offers, orders (= proxies) with their rotation times and fingerprints, recoveries, deferred orders, batch orders,
 * subscriptions, feedback, the failure queue, the request log, the id counter and the clock. Handlers
 * (`handlers.ts`) read and change it only through this object.
 *
 * Deterministic: ids, logins, ports and rotation tokens come from one counter; time is a fixed epoch moved only by
 * `advanceClock`. Money is kept in integer cents.
 */
import type { Period, Protocol, ProxyType } from '../types'

/** What the mock sells: one offer per country and type. */
export interface MockOffer {
  /** ISO 3166-1 alpha-2. */
  country: string
  type: ProxyType
  operator: string
  city: string
  /** Default: the city. */
  region?: string
  protocol: Protocol[]
  /** Period (days) → price of one proxy, `"2.50"`. */
  prices: Partial<Record<Period, string>>
  stock: number
  /** Server rotation within the city. Default `true` for private, `false` for shared. */
  cityRotation?: boolean
}

export interface MockOptions {
  /** Token the mock accepts as `Authorization: Bearer <apiKey>`. Default `mock-key`. */
  apiKey?: string
  /** Starting balance, USD. Default `'100.00'`. */
  balance?: string
  /** What is on sale; replaces the defaults. */
  offers?: MockOffer[]
  /** Start of the mock clock. Default `2026-01-01T00:00:00Z`. Moves only with `advanceClock`. */
  clock?: Date | string
}

/** A bought proxy (order) as the mock stores it. Times are seconds since the Unix epoch. */
export interface MockOrder {
  id: number
  proxyId: number
  country: string
  region: string
  city: string
  operator: string
  type: ProxyType
  protocol: Protocol
  protocols: Protocol[]
  login: string
  password: string
  host: string
  port: number
  /** 64 characters. */
  token: string
  cityRotation: boolean
  rotateIpFreq: number
  rotateCityFreq: number
  fingerprint: string | null
  /** Cents. */
  price: number
  period: Period
  /** Periods of the offer, for `prolong_period` validation. */
  periods: Period[]
  prolongPeriod: number | null
  batchOrderId: number | null
  startAt: number
  stopAt: number
  updatedAt: number
  /** Last `rotate?token=` (120 s window), `orders/{id}/rotate` (60 s), `rotate-city` (180 s). */
  rotatedByTokenAt: number | null
  rotatedByOrderAt: number | null
  rotatedCityAt: number | null
  protocolChanges: number
}

/** One request the mock received. */
export interface MockRequest {
  method: string
  /** Path relative to `/api/`, e.g. `client/v1/balance`, `v1/sale/pools`. */
  path: string
  /** Query as sent: repeated keys (`geo_country[]`) become arrays. */
  query: Record<string, string | string[]>
  /** Parsed JSON body, `undefined` without one. */
  body: unknown
  /** Request headers, lowercase names. */
  headers: Record<string, string>
}

/** A queued failure: the next matching request answers `status` with `body`, or a non-JSON body when `transport`. */
export interface MockFailure {
  path?: string
  status: number
  body?: unknown
  transport: boolean
}

export interface MockRecovery {
  id: number
  orderId: number
  replaceAllowed: boolean
  at: number
}

export interface MockFeedback {
  id: number
  orderId: number
  rating: boolean | null
  review: string | null
  createdAt: number
  updatedAt: number
}

export interface MockDeferred {
  id: number
  filters: Record<string, unknown>
  period: Period
  price: number
  proxyId: number | null
  at: number
}

export interface MockSubscription {
  id: number
  email: string
  filters: Record<string, unknown>
  period: Period | null
  at: number
}

export interface MockProtocolChange {
  id: number
  orderId: number
  changes: Record<string, { from: string | number; to: string | number }>
  at: number
}

export const MOCK_USER_ID = 1
export const PERIODS: readonly Period[] = [1, 7, 14, 30]
export const FINGERPRINTS: readonly string[] = ['Windows 7', 'Windows', 'Linux', 'MacOS X', 'Android', 'iOS (low speed!)']

/** 2026-01-01T00:00:00Z in seconds. A literal: a top-level `Date.UTC(...)` call would defeat tree-shaking. */
const EPOCH = 1_767_225_600

export const DEFAULT_OFFERS: readonly MockOffer[] = [
  {
    country: 'DE',
    type: 'private',
    operator: 'Vodafone',
    city: 'Berlin',
    region: 'Land Berlin',
    protocol: ['http', 'socks5'],
    prices: { 1: '2.50', 7: '12.00', 30: '40.00' },
    stock: 5,
  },
  {
    country: 'US',
    type: 'shared',
    operator: 'Verizon',
    city: 'New York',
    region: 'New York',
    protocol: ['http', 'socks5'],
    prices: { 1: '0.90', 7: '5.00', 30: '18.00' },
    stock: 5,
  },
]

/** `"2.50"` → 250. Only plain decimals with at most 2 fraction digits; anything else is `null`. */
export function toCents(money: unknown): number | null {
  if (typeof money !== 'string') return null
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(money)
  if (!m) return null
  const cents = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'))
  return m[1] ? -cents : cents
}

/** 250 → `"2.50"`. */
export function fromCents(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** `YYYY-MM-DDTHH:MM:SS.000000Z`, the form the backend sends. */
export function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, '.000000Z')
}

export class MockState {
  readonly apiKey: string
  readonly #startBalance: number
  readonly #startOffers: readonly MockOffer[]
  readonly #startClock: number

  /** Cents. */
  balance = 0
  offers: MockOffer[] = []
  orders = new Map<number, MockOrder>()
  recoveries = new Map<number, MockRecovery>()
  feedback = new Map<number, MockFeedback>()
  deferred: MockDeferred[] = []
  subscriptions: MockSubscription[] = []
  protocolChanges: MockProtocolChange[] = []
  /** Batch orders: id → created at. */
  batches = new Map<number, number>()
  requests: MockRequest[] = []
  failures: MockFailure[] = []
  /** Source of every id, login, port and token. */
  seq = 0
  /** Seconds since the Unix epoch. */
  now = 0

  constructor(options: MockOptions = {}) {
    this.apiKey = options.apiKey ?? 'mock-key'
    const balance = toCents(options.balance ?? '100.00')
    if (balance === null) throw new TypeError(`MockOnlineProxy: balance must be a decimal string, got ${String(options.balance)}`)
    this.#startBalance = balance
    this.#startOffers = options.offers ?? DEFAULT_OFFERS
    this.#startClock = options.clock === undefined ? EPOCH : Math.floor(new Date(options.clock).getTime() / 1000)
    if (!Number.isFinite(this.#startClock)) throw new TypeError(`MockOnlineProxy: invalid clock ${String(options.clock)}`)
    this.reset()
  }

  reset(): void {
    this.balance = this.#startBalance
    this.offers = this.#startOffers.map((o) => structuredClone(o))
    this.orders.clear()
    this.recoveries.clear()
    this.feedback.clear()
    this.deferred = []
    this.subscriptions = []
    this.protocolChanges = []
    this.batches.clear()
    this.requests = []
    this.failures = []
    this.seq = 0
    this.now = this.#startClock
  }

  nextId(): number {
    return ++this.seq
  }

  /** Remove and return the first queued failure that applies to `path`. */
  takeFailure(path: string): MockFailure | undefined {
    const i = this.failures.findIndex((f) => f.path === undefined || f.path === path)
    return i < 0 ? undefined : this.failures.splice(i, 1)[0]
  }

  /** Whether the order is running now (started, not expired). */
  active(order: MockOrder): boolean {
    return order.stopAt > this.now
  }

  /** Buy one proxy of `offer` for `period` at `price` cents: stock −1, balance −price. */
  buy(offer: MockOffer, period: Period, price: number, protocol?: Protocol, batchOrderId: number | null = null): MockOrder {
    const id = this.nextId()
    offer.stock--
    this.balance -= price
    const order: MockOrder = {
      id,
      proxyId: 10_000 + id,
      country: offer.country,
      region: offer.region ?? offer.city,
      city: offer.city,
      operator: offer.operator,
      type: offer.type,
      protocol: protocol ?? offer.protocol[0] ?? 'http',
      protocols: [...offer.protocol],
      login: `user${id}`,
      password: `pass${id}`,
      host: `proxy${id}.mock.invalid`,
      port: 10_000 + id,
      token: `t${String(id).padStart(63, '0')}`,
      cityRotation: offer.cityRotation ?? offer.type === 'private',
      rotateIpFreq: 0,
      rotateCityFreq: 0,
      fingerprint: null,
      price,
      period,
      periods: PERIODS.filter((p) => offer.prices[p] !== undefined),
      prolongPeriod: null,
      batchOrderId,
      startAt: this.now,
      stopAt: this.now + period * 86_400,
      updatedAt: this.now,
      rotatedByTokenAt: null,
      rotatedByOrderAt: null,
      rotatedCityAt: null,
      protocolChanges: 0,
    }
    this.orders.set(id, order)
    return order
  }
}
