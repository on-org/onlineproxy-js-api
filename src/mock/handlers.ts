/**
 * The mock's routes: method + path (relative to `/api/`) → handler. A handler gets the state, the request and the
 * path parameters and returns the HTTP answer the real backend would send. Shapes follow `openapi/*.yml` and the
 * live captures; behaviour follows `CONVENTIONS.md` "Backend facts". Auth, queued failures and unknown routes are the
 * transport's job (`index.ts`), not the handlers'.
 */
import type { Period, Protocol, ProxyType } from '../types'
import {
  FINGERPRINTS,
  fromCents,
  iso,
  MOCK_USER_ID,
  PERIODS,
  toCents,
  type MockOffer,
  type MockOrder,
  type MockRequest,
  type MockState,
} from './state'

export interface Reply {
  status: number
  /** JSON body; absent for 204. */
  json?: unknown
  /** Non-JSON body (vpn-config). */
  text?: string
  headers?: Record<string, string>
}

export type Handler = (state: MockState, req: MockRequest, params: number[]) => Reply

export interface Route {
  methods: readonly string[]
  pattern: RegExp
  handler: Handler
  /** Answers without a bearer token. */
  public?: boolean
}

/** Wire filters, as in request bodies (`geo_country`, …, `city_rotation`). */
interface WireFilter {
  geo_country?: string[]
  geo_region?: string[]
  geo_city?: string[]
  geo_operator?: string[]
  type?: string[]
  protocol?: string[]
  city_rotation?: boolean
}

const LIST_KEYS = ['geo_country', 'geo_region', 'geo_city', 'geo_operator', 'type', 'protocol'] as const
const CITY_FREQS = [0, 2, 8, 12, 24]
const MIN_PRICE = 30
const FEE_PERCENT = 30
const PER_PAGE = 15
const SITE = 'https://onlineproxy.io/api/'

// ----- replies -----

const ok = (json: unknown, status = 200): Reply => ({ status, json })
const fail = (status: number, message: string, headers?: Record<string, string>): Reply => ({ status, json: { message }, headers })
const notFound = (model = 'Order'): Reply => fail(404, `${model} not found.`)

/** 422 in Laravel's shape: `message` is the first error plus "(and N more errors)". */
function invalid(errors: Record<string, string[]>): Reply {
  const all = Object.values(errors).flat()
  const more = all.length - 1
  const message = more > 0 ? `${all[0]} (and ${more} more error${more > 1 ? 's' : ''})` : (all[0] ?? 'The given data was invalid.')
  return { status: 422, json: { message, errors } }
}

/** 429 for a per-proxy cooldown: remaining seconds in the message and `Retry-After`. */
function cooldown(state: MockState, last: number | null, window: number): Reply | null {
  if (last === null || state.now - last >= window) return null
  const left = window - (state.now - last)
  return fail(429, `Too many attempts. Try again in ${left} seconds.`, { 'Retry-After': String(left) })
}

// ----- request reading -----

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const bodyOf = (req: MockRequest): Record<string, unknown> => (isObject(req.body) ? req.body : {})

/** Values of `key[]` in the query. */
function qlist(req: MockRequest, key: string): string[] {
  const v = req.query[`${key}[]`]
  return v === undefined ? [] : Array.isArray(v) ? v : [v]
}

const qone = (req: MockRequest, key: string): string | undefined => {
  const v = req.query[key]
  return Array.isArray(v) ? v[0] : v
}

const BOOL_TRUE = ['1', 'true', 'on', 'yes']
const BOOL_ANY = [...BOOL_TRUE, '0', 'false', 'off', 'no']

function queryFilter(req: MockRequest, prefix = ''): WireFilter {
  const key = (k: string) => (prefix ? `${prefix}[${k}]` : k)
  const f: WireFilter = {}
  for (const k of LIST_KEYS) {
    const values = qlist(req, key(k))
    if (values.length) f[k] = values
  }
  return f
}

/** `filters` of a JSON body: 422 errors when a list is not an array. */
function bodyFilter(body: Record<string, unknown>, errors: Record<string, string[]>): WireFilter {
  const raw = body.filters
  if (raw === undefined || raw === null) return {}
  if (!isObject(raw)) {
    errors.filters = ['The filters field must be an array.']
    return {}
  }
  const f: WireFilter = {}
  for (const k of LIST_KEYS) {
    const v = raw[k]
    if (v === undefined || v === null) continue
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) errors[`filters.${k}`] = [`The filters.${k} field must be an array.`]
    else if (v.length) f[k] = v as string[]
  }
  if (raw.city_rotation !== undefined) {
    const v = raw.city_rotation
    if (typeof v === 'boolean') f.city_rotation = v
    else if (BOOL_ANY.includes(String(v))) f.city_rotation = BOOL_TRUE.includes(String(v))
    else errors['filters.city_rotation'] = ['The filters.city_rotation field must be true or false.']
  }
  return f
}

/** Laravel's `integer` + `in` rule on a body or query value. */
function intIn(value: unknown, allowed: readonly number[]): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : NaN
  return Number.isInteger(n) && allowed.includes(n) ? n : null
}

/** A money string from the body (a JSON number is rejected) or the query: positive, ≤ 999999.99, cents. */
function price(value: unknown, errors: Record<string, string[]>): number {
  if (value === undefined || value === null || value === '') {
    errors.price = ['The price field is required.']
    return 0
  }
  const cents = typeof value === 'string' && /^\d+(\.\d{1,2})?$/.test(value) ? toCents(value) : null
  if (cents === null || cents <= 0 || cents > 99_999_999) {
    errors.price = ['The price field format is invalid.']
    return 0
  }
  return cents
}

function period(value: unknown, errors: Record<string, string[]>, required = true): Period | null {
  if (value === undefined || value === null || value === '') {
    if (required) errors.period = ['The period field is required.']
    return null
  }
  const p = intIn(value, PERIODS)
  if (p === null) errors.period = ['The selected period is invalid.']
  return p as Period | null
}

// ----- catalog -----

function matches(offer: MockOffer, f: WireFilter): boolean {
  const has = (list: string[] | undefined, value: string) => !list?.length || list.includes(value)
  return (
    has(f.geo_country, offer.country) &&
    has(f.geo_region, offer.region ?? offer.city) &&
    has(f.geo_city, offer.city) &&
    has(f.geo_operator, offer.operator) &&
    has(f.type, offer.type) &&
    (!f.protocol?.length || offer.protocol.some((p) => f.protocol!.includes(p))) &&
    (!f.city_rotation || (offer.cityRotation ?? offer.type === 'private'))
  )
}

const inStock = (state: MockState, f: WireFilter): MockOffer[] => state.offers.filter((o) => o.stock > 0 && matches(o, f))

const offerPrice = (offer: MockOffer, p: Period): number | null => toCents(offer.prices[p])

/** Minimum price of `p` among `offers`, cents; `null` when none sells it. */
function minPrice(offers: MockOffer[], p: Period): number | null {
  const prices = offers.map((o) => offerPrice(o, p)).filter((c): c is number => c !== null)
  return prices.length ? Math.min(...prices) : null
}

const unique = <T>(values: T[], key: (v: T) => string = String): T[] => {
  const seen = new Set<string>()
  return values.filter((v) => !seen.has(key(v)) && seen.add(key(v)))
}

/** The protocol a purchase gets: the first one of the offer the filter allows. */
const pickProtocol = (offer: MockOffer, f: WireFilter): Protocol =>
  offer.protocol.find((p) => !f.protocol?.length || f.protocol.includes(p)) ?? offer.protocol[0] ?? 'http'

const saleFilters = (f: WireFilter) => ({
  geo_country: f.geo_country ?? [],
  geo_region: f.geo_region ?? [],
  geo_city: f.geo_city ?? [],
  geo_operator: f.geo_operator ?? [],
  type: f.type ?? [],
  protocol: f.protocol ?? [],
  city_rotation: f.city_rotation ?? false,
})

// ----- views -----

function proxyView(o: MockOrder) {
  return {
    id: o.id,
    login: o.login,
    password: o.password,
    protocol: o.protocol,
    host: o.host,
    port: o.port,
    geo_country: o.country,
    geo_city: o.city,
    geo_operator: o.operator,
    private: o.type === 'private',
    rotate_ip_url: `${SITE}client/v1/rotate?token=${o.token}`,
    rotate_ip_freq: o.rotateIpFreq,
    rotate_ip_freq_options: null,
    city_rotation: o.cityRotation,
    rotate_city_freq: o.rotateCityFreq,
    start_at: iso(o.startAt),
    stop_at: iso(o.stopAt),
  }
}

function orderView(o: MockOrder) {
  const fee = Math.max(MIN_PRICE, Math.round((o.price * FEE_PERCENT) / 100))
  const rotatedAt = Math.max(o.rotatedByTokenAt ?? -1, o.rotatedByOrderAt ?? -1)
  return {
    id: o.id,
    proxy_id: o.proxyId,
    user_id: MOCK_USER_ID,
    login: o.login,
    password: o.password,
    protocol: o.protocol,
    host: o.host,
    port: o.port,
    ip_version: 'IPv4',
    private: o.type === 'private',
    geo_country: o.country,
    geo_region: o.region,
    geo_city: o.city,
    geo_operator: o.operator,
    rotate_ip_token: o.token,
    rotate_ip_freq: o.rotateIpFreq,
    ip_rotated_at: rotatedAt < 0 ? null : iso(rotatedAt),
    city_rotation: o.cityRotation,
    rotate_city_freq: o.rotateCityFreq,
    city_rotated_at: o.rotatedCityAt === null ? null : iso(o.rotatedCityAt),
    credentials_changed_at: null,
    credentials_change_seen_at: null,
    fingerprint: o.fingerprint,
    price: fromCents(o.price),
    fee: fromCents(fee),
    income: fromCents(o.price - fee),
    bonus: null,
    prolong_period: o.prolongPeriod,
    prolong_status: null,
    prolong_order_id: null,
    period: o.period,
    batch_order_id: o.batchOrderId,
    stop_at: iso(o.stopAt),
    created_at: iso(o.startAt),
    updated_at: iso(o.updatedAt),
  }
}

const buyerOrderView = (o: MockOrder) => ({
  ...orderView(o),
  proxy: { id: o.proxyId, hostname: null },
  cashback: null,
  debit_bonus_transaction: null,
  credit_bonus_transaction: null,
})

// ----- client API -----

function order(state: MockState, req: MockRequest): Reply {
  const body = bodyOf(req)
  const errors: Record<string, string[]> = {}
  const f = bodyFilter(body, errors)
  const p = period(body.period, errors)
  const cents = price(body.price, errors)
  if (Object.keys(errors).length) return invalid(errors)

  const offers = inStock(state, f)
  const min = minPrice(offers, p!)
  const offer = offers.find((o) => offerPrice(o, p!) === min)
  if (!offer || min !== cents) return fail(400, 'No proxies available to order')
  if (state.balance < cents) return fail(400, 'Low Balance')
  return ok(proxyView(state.buy(offer, p!, cents, pickProtocol(offer, f))), 201)
}

function updateFreqs(o: MockOrder, body: Record<string, unknown>, errors: Record<string, string[]>): void {
  const ipFreq = body.rotate_ip_freq
  if (ipFreq !== undefined) {
    if (typeof ipFreq !== 'number' || !Number.isInteger(ipFreq)) errors.rotate_ip_freq = ['The rotate ip freq field must be an integer.']
    else if (ipFreq > 60) errors.rotate_ip_freq = ['The rotate ip freq must not be greater than 60.']
    else if (ipFreq < 0) errors.rotate_ip_freq = ['The rotate ip freq must be at least 0.']
  }
  const cityFreq = body.rotate_city_freq
  if (cityFreq !== undefined) {
    if (intIn(cityFreq, CITY_FREQS) === null) errors.rotate_city_freq = ['The selected rotate city freq is invalid.']
    else if (cityFreq !== 0 && !o.cityRotation) {
      errors.rotate_city_freq = ['Proxy does not support server rotation within the city.']
    }
  }
}

function applyFreqs(state: MockState, o: MockOrder, body: Record<string, unknown>): void {
  if (body.rotate_ip_freq !== undefined) o.rotateIpFreq = Number(body.rotate_ip_freq)
  if (body.rotate_city_freq !== undefined) o.rotateCityFreq = Number(body.rotate_city_freq)
  o.updatedAt = state.now
}

function updateProxy(state: MockState, req: MockRequest, o: MockOrder): Reply {
  const body = bodyOf(req)
  const errors: Record<string, string[]> = {}
  updateFreqs(o, body, errors)
  if (Object.keys(errors).length) return invalid(errors)
  if (!state.active(o)) return fail(400, 'Proxy expired.')
  applyFreqs(state, o, body)
  return ok(proxyView(o))
}

function rotateCity(state: MockState, o: MockOrder): Reply {
  if (!o.cityRotation) return fail(400, 'Proxy does not support server rotation within the city.')
  if (!state.active(o)) return fail(400, 'Order is not on sale')
  const wait = cooldown(state, o.rotatedCityAt, 180)
  if (wait) return wait
  o.rotatedCityAt = state.now
  return ok({ message: 'Proxy server within the city will be changed soon.' }, 202)
}

function fingerprintProfiles(o: MockOrder): Reply {
  if (o.type !== 'private') return fail(400, "Provider doesn't support fingerprint.")
  return ok({ profiles: FINGERPRINTS, current: o.fingerprint })
}

function setFingerprint(state: MockState, req: MockRequest, o: MockOrder): Reply {
  const body = bodyOf(req)
  if (!('fingerprint' in body)) return invalid({ fingerprint: ['The fingerprint field must be present.'] })
  const value = body.fingerprint
  if (o.type !== 'private') {
    return value === null
      ? fail(400, "Provider doesn't support fingerprint.")
      : invalid({ fingerprint: ["Provider doesn't support fingerprint."] })
  }
  if (value !== null && (typeof value !== 'string' || !FINGERPRINTS.includes(value))) {
    return invalid({ fingerprint: ['Invalid fingerprint value.'] })
  }
  if (!state.active(o)) return fail(400, 'Order is not on sale')
  o.fingerprint = value
  o.updatedAt = state.now
  return { status: 204 }
}

function rotateByToken(state: MockState, req: MockRequest): Reply {
  const fromBody = bodyOf(req).token
  const token = fromBody ?? qone(req, 'token')
  if (token === undefined || token === null || token === '') return invalid({ token: ['The token field is required.'] })
  if (typeof token !== 'string') return invalid({ token: ['The token field must be a string.'] })
  if (token.length !== 64) return invalid({ token: ['The token field must be 64 characters.'] })
  const o = [...state.orders.values()].find((x) => x.token === token)
  if (!o || !state.active(o)) return fail(400, "Proxy expired or doesn't exist.")
  const wait = cooldown(state, o.rotatedByTokenAt, 120)
  if (wait) return wait
  o.rotatedByTokenAt = state.now
  return ok({ message: 'Proxy IP-address will be rotated soon.' }, 202)
}

// ----- sale -----

function catalog(state: MockState): Reply {
  const countries = unique(state.offers.map((o) => o.country))
  const types: ProxyType[] = ['shared', 'private']
  const priceOf = (country: string, type: ProxyType, periods: readonly Period[]): string | null => {
    const offers = state.offers.filter((o) => o.country === country && o.type === type && o.stock > 0)
    const prices = periods.map((p) => minPrice(offers, p)).filter((c): c is number => c !== null)
    return prices.length ? fromCents(Math.min(...prices)) : null
  }
  return ok(
    countries.map((country) => ({
      country,
      types: types.map((type) => ({ type, price: priceOf(country, type, [1, 7, 30]) })),
      periods: ([1, 7, 30] as const).map((p) => ({ period: p, types: types.map((type) => ({ type, price: priceOf(country, type, [p]) })) })),
    })),
  )
}

function pools(state: MockState, req: MockRequest): Reply {
  const errors: Record<string, string[]> = {}
  const p = period(qone(req, 'period'), errors, false)
  const rotation = qone(req, 'city_rotation')
  if (rotation !== undefined && !BOOL_ANY.includes(rotation)) errors.city_rotation = ['The city rotation field must be true or false.']
  if (Object.keys(errors).length) return invalid(errors)
  const f = { ...queryFilter(req), city_rotation: rotation !== undefined && BOOL_TRUE.includes(rotation) }
  const items: Array<{ filters: { geo_country: string; type: ProxyType }; count: number; price: string; period: Period }> = []
  for (const per of p === null ? PERIODS : [p]) {
    for (const o of inStock(state, f)) {
      const cents = offerPrice(o, per)
      if (cents === null) continue
      const same = items.find(
        (i) => i.period === per && i.filters.geo_country === o.country && i.filters.type === o.type && i.price === fromCents(cents),
      )
      if (same) same.count += o.stock
      else items.push({ filters: { geo_country: o.country, type: o.type }, count: o.stock, price: fromCents(cents), period: per })
    }
  }
  return ok({ data: items })
}

/** In-stock offers of the pool with exactly `cents` for `p`, and their total stock. */
function pool(state: MockState, f: WireFilter, p: Period, cents: number): { offers: MockOffer[]; stock: number } {
  const offers = inStock(state, f).filter((o) => offerPrice(o, p) === cents)
  return { offers, stock: offers.reduce((n, o) => n + o.stock, 0) }
}

function offer(state: MockState, req: MockRequest): Reply {
  const errors: Record<string, string[]> = {}
  const type = qone(req, 'filters[type]')
  if (!type) errors['filters.type'] = ['The filters.type field is required.']
  else if (type !== 'private' && type !== 'shared') errors['filters.type'] = ['The selected filters.type is invalid.']
  const p = period(qone(req, 'period'), errors)
  const cents = price(qone(req, 'price'), errors)
  const countRaw = qone(req, 'count')
  const count = countRaw === undefined ? null : intIn(countRaw, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  if (countRaw === undefined) errors.count = ['The count field is required.']
  else if (count === null) errors.count = ['The count field must be between 1 and 10.']
  if (Object.keys(errors).length) return invalid(errors)

  const rotation = qone(req, 'filters[city_rotation]')
  const f: WireFilter = { ...queryFilter(req, 'filters'), type: [type!], city_rotation: rotation !== undefined && BOOL_TRUE.includes(rotation) }
  const { offers, stock } = pool(state, f, p!, cents)
  if (stock < count!) return fail(400, 'No proxies available to order')
  const isPrivate = type === 'private'
  return ok({
    geo_city: unique(offers.map((o) => o.city)),
    geo_operator: unique(offers.map((o) => o.operator)),
    rotate: isPrivate ? { configurable: true, freq: null } : { configurable: false, freq: [5, 10, 15] },
    network: ['4g'],
    vpn: false,
    fingerprint_supported: isPrivate,
  })
}

/** Body of `sale/order` and `deferred-orders`: filters, period, price, showcase ids. */
function saleBody(req: MockRequest) {
  const body = bodyOf(req)
  const errors: Record<string, string[]> = {}
  const f = bodyFilter(body, errors)
  const p = period(body.period, errors)
  const cents = price(body.price, errors)
  const hasProxy = body.proxy_id !== undefined && body.proxy_id !== null
  const hasShop = body.referrer_shop_id !== undefined && body.referrer_shop_id !== null
  if (hasProxy && !hasShop) errors.referrer_shop_id = ['The referrer shop id field is required when proxy id is present.']
  if (hasShop && !hasProxy) errors.proxy_id = ['The proxy id field is required when referrer shop id is present.']
  // Showcases are not modelled: no proxy belongs to a seller.
  if (hasProxy && hasShop) errors.proxy_id = ['The proxy_id is invalid.']
  return { f, p: p!, cents, errors }
}

function saleOrder(state: MockState, req: MockRequest): Reply {
  const { f, p, cents, errors } = saleBody(req)
  if (Object.keys(errors).length) return invalid(errors)
  const { offers } = pool(state, f, p, cents)
  if (!offers[0] || cents < MIN_PRICE) return fail(400, 'No proxies available to order')
  if (state.balance < cents) return fail(400, 'Insufficient funds.')
  return ok({ data: orderView(state.buy(offers[0], p, cents, pickProtocol(offers[0], f))) }, 201)
}

function batchOrder(state: MockState, req: MockRequest): Reply {
  const body = bodyOf(req)
  const errors: Record<string, string[]> = {}
  const f = bodyFilter(body, errors)
  const p = period(body.period, errors)
  const cents = price(body.price, errors)
  const count = intIn(body.count, [2, 3, 4, 5, 6, 7, 8, 9, 10])
  if (body.count === undefined) errors.count = ['The count field is required.']
  else if (count === null) errors.count = ['The count field must be between 2 and 10.']
  if (Object.keys(errors).length) return invalid(errors)

  const { offers, stock } = pool(state, f, p!, cents)
  if (stock < count! || cents < MIN_PRICE) return fail(400, 'No proxies available to order')
  if (state.balance < cents * count!) return fail(400, 'Insufficient funds.')
  // The real job runs in the background; the mock buys all `count` at once (all or nothing).
  const id = state.nextId()
  state.batches.set(id, state.now)
  for (let i = 0; i < count!; i++) {
    const o = offers.find((x) => x.stock > 0)!
    state.buy(o, p!, cents, pickProtocol(o, f), id)
  }
  return ok(
    {
      data: {
        id,
        user_id: MOCK_USER_ID,
        filters: saleFilters(f),
        period: p,
        price: fromCents(cents),
        count,
        status: 'new',
        created_at: iso(state.now),
        updated_at: iso(state.now),
      },
    },
    201,
  )
}

const MAX_SUBSCRIPTIONS = 25

function subscribe(state: MockState, req: MockRequest): Reply {
  const body = bodyOf(req)
  const errors: Record<string, string[]> = {}
  const f = bodyFilter(body, errors)
  const p = period(body.period, errors, false)
  const email = body.email
  if (email === undefined || email === null || email === '') errors.email = ['The email field is required.']
  else if (typeof email !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(email)) errors.email = ['The email field must be a valid email address.']
  if (Object.keys(errors).length) return invalid(errors)

  const stocked = inStock(state, f).some((o) => (p === null ? Object.keys(o.prices).length > 0 : offerPrice(o, p) !== null))
  if (stocked) return fail(400, 'Proxy in stock')
  const filters = saleFilters(f)
  const view = (s: (typeof state.subscriptions)[number]) => ({
    id: s.id,
    user_id: MOCK_USER_ID,
    email: s.email,
    filters: s.filters,
    period: s.period,
    check_at: null,
    satisfied_at: null,
    created_at: iso(s.at),
    updated_at: iso(s.at),
  })
  const same = state.subscriptions.find((s) => s.email === email && s.period === p && JSON.stringify(s.filters) === JSON.stringify(filters))
  if (same) return ok({ data: view(same) })
  if (state.subscriptions.length >= MAX_SUBSCRIPTIONS) return fail(429, 'The limit of 25 active subscriptions has been reached')
  const sub = { id: state.nextId(), email: email as string, filters, period: p, at: state.now }
  state.subscriptions.push(sub)
  return ok({ data: view(sub) }, 201)
}

const deferredView = (d: MockState['deferred'][number]) => ({
  id: d.id,
  user_id: MOCK_USER_ID,
  payment_order_id: null,
  shop_user_id: null,
  proxy_id: d.proxyId,
  filters: d.filters,
  period: d.period,
  price: fromCents(d.price),
  test_allow_real: false,
  // Nothing links it to a top-up in the mock, so it stays `new`.
  status: 'new',
  order_id: null,
  created_at: iso(d.at),
  updated_at: iso(d.at),
})

function deferredOrders(state: MockState, req: MockRequest): Reply {
  const status = qone(req, 'status')
  const recent = qone(req, 'recent')
  const errors: Record<string, string[]> = {}
  const statuses = ['new', 'pending', 'success', 'missing', 'low_balance', 'failed', 'expired']
  if (status !== undefined && !statuses.includes(status)) errors.status = ['The selected status is invalid.']
  if (recent !== undefined && recent !== '0' && recent !== '1') errors.recent = ['The recent field must be true or false.']
  if (Object.keys(errors).length) return invalid(errors)
  const list = state.deferred
    .filter(() => status === undefined || status === 'new')
    .filter((d) => recent !== '1' || state.now - d.at <= 30 * 60)
  return ok({ data: list.map(deferredView) })
}

function createDeferredOrder(state: MockState, req: MockRequest): Reply {
  const { f, p, cents, errors } = saleBody(req)
  if (Object.keys(errors).length) return invalid(errors)
  if (!pool(state, f, p, cents).offers.length) return fail(400, 'No proxies available to order')
  const d = { id: state.nextId(), filters: saleFilters(f), period: p, price: cents, proxyId: null, at: state.now }
  state.deferred.push(d)
  return ok({ data: deferredView(d) }, 201)
}

// ----- orders -----

/** `from`/`to` as seconds; a value without an offset is UTC+3, as on the backend. */
function parseTime(value: string): number | null {
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value.includes('T') || value.includes(' ') ? value : `${value}T00:00:00`}+03:00`
  const ms = new Date(withZone.replace(' ', 'T')).getTime()
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null
}

function listOrders(state: MockState, req: MockRequest): Reply {
  const errors: Record<string, string[]> = {}
  const bounds: Record<'from' | 'to', number | null> = { from: null, to: null }
  for (const key of ['from', 'to'] as const) {
    const v = qone(req, key)
    if (v === undefined) continue
    bounds[key] = parseTime(v)
    if (bounds[key] === null) errors[key] = [`The ${key} field must be a valid date.`]
  }
  if (Object.keys(errors).length) return invalid(errors)
  const page = Math.max(1, Number.parseInt(qone(req, 'page') ?? '1', 10) || 1)
  const all = [...state.orders.values()]
    .filter((o) => (bounds.from === null || o.startAt >= bounds.from) && (bounds.to === null || o.startAt <= bounds.to))
    .sort((a, b) => b.id - a.id)
  const total = all.length
  const lastPage = Math.max(1, Math.ceil(total / PER_PAGE))
  const data = all.slice((page - 1) * PER_PAGE, page * PER_PAGE).map(buyerOrderView)
  const path = `${SITE}v1/orders/buyer`
  const url = (n: number) => `${path}?page=${n}`
  const pages = Array.from({ length: lastPage }, (_, i) => ({ url: url(i + 1), label: String(i + 1), page: i + 1, active: i + 1 === page }))
  return ok({
    data,
    links: { first: url(1), last: url(lastPage), prev: page > 1 ? url(page - 1) : null, next: page < lastPage ? url(page + 1) : null },
    meta: {
      current_page: page,
      from: data.length ? (page - 1) * PER_PAGE + 1 : null,
      last_page: lastPage,
      links: [
        { url: page > 1 ? url(page - 1) : null, label: '&laquo; Previous', page: page > 1 ? page - 1 : null, active: false },
        ...pages,
        { url: page < lastPage ? url(page + 1) : null, label: 'Next &raquo;', page: page < lastPage ? page + 1 : null, active: false },
      ],
      path,
      per_page: PER_PAGE,
      to: data.length ? (page - 1) * PER_PAGE + data.length : null,
      total,
    },
  })
}

function updateOrder(state: MockState, req: MockRequest, o: MockOrder): Reply {
  const body = bodyOf(req)
  const errors: Record<string, string[]> = {}
  updateFreqs(o, body, errors)
  const prolong = body.prolong_period
  if (prolong !== undefined && prolong !== null && intIn(prolong, o.periods) === null) {
    errors.prolong_period = ['The selected renewal period is not available.']
  }
  if (Object.keys(errors).length) return invalid(errors)
  if (!state.active(o)) return fail(400, 'Proxy expired.')
  applyFreqs(state, o, body)
  if (prolong !== undefined) o.prolongPeriod = prolong === null ? null : Number(prolong)
  return ok({ data: orderView(o) })
}

function rotateOrder(state: MockState, o: MockOrder): Reply {
  if (!state.active(o)) return fail(400, 'Order is not on sale')
  const wait = cooldown(state, o.rotatedByOrderAt, 60)
  if (wait) return wait
  o.rotatedByOrderAt = state.now
  return ok({ rotate_ip_available_in: 60 }, 202)
}

function changeProtocol(state: MockState, req: MockRequest, o: MockOrder): Reply {
  const to = bodyOf(req).protocol
  if (to === undefined || to === null) return invalid({ protocol: ['The protocol field is required.'] })
  if ((to !== 'http' && to !== 'socks5') || to === o.protocol) return invalid({ protocol: ['The selected protocol is invalid.'] })
  if (!state.active(o) || !o.protocols.includes(to) || o.protocolChanges >= 2) return fail(400, 'Protocol change is not available.')
  const changes = { protocol: { from: o.protocol, to }, port: { from: o.port, to: o.port + 10_000 } }
  o.protocol = to
  o.port += 10_000
  o.protocolChanges++
  o.updatedAt = state.now
  const change = { id: state.nextId(), orderId: o.id, changes, at: state.now }
  state.protocolChanges.push(change)
  return ok(
    { data: { id: change.id, order_id: o.id, changes, created_at: iso(change.at), updated_at: iso(change.at) } },
    201,
  )
}

const recoveryView = (r: MockState['recoveries'] extends Map<number, infer R> ? R : never) => ({
  id: r.id,
  order_id: r.orderId,
  replace_allowed: r.replaceAllowed,
  state: 'postcheck',
  precheck: false,
  reboot: 'success',
  postcheck: true,
  replace: null,
  replace_changes: null,
  // The mock recovers at once: the reboot helps.
  status: 'success',
  ticket_id: null,
  available_in: 0,
  created_at: iso(r.at),
  updated_at: iso(r.at),
})

function recover(state: MockState, req: MockRequest, o: MockOrder): Reply {
  const allowed = bodyOf(req).replace_allowed
  if (allowed === undefined || allowed === null) return invalid({ replace_allowed: ['The replace allowed field is required.'] })
  if (typeof allowed !== 'boolean') return invalid({ replace_allowed: ['The replace allowed field must be true or false.'] })
  if (o.type !== 'private') return fail(400, 'Recovery is not supported.')
  if (!state.active(o)) return fail(400, 'Order is not on sale')
  const r = { id: state.nextId(), orderId: o.id, replaceAllowed: allowed, at: state.now }
  state.recoveries.set(r.id, r)
  return ok({ data: recoveryView(r) }, 201)
}

function feedback(state: MockState, req: MockRequest, o: MockOrder): Reply {
  const body = bodyOf(req)
  const errors: Record<string, string[]> = {}
  let rating: boolean | undefined
  if (body.rating !== undefined) {
    if ([true, 1, '1'].includes(body.rating as never)) rating = true
    else if ([false, 0, '0'].includes(body.rating as never)) rating = false
    else errors.rating = ['The rating field must be true or false.']
  }
  const review = body.review
  if (review !== undefined && (typeof review !== 'string' || review.length < 4 || review.length > 255)) {
    errors.review = ['The review field must be between 4 and 255 characters.']
  }
  if (Object.keys(errors).length) return invalid(errors)
  const existing = state.feedback.get(o.id)
  const fb = existing ?? { id: state.nextId(), orderId: o.id, rating: null, review: null, createdAt: state.now, updatedAt: state.now }
  if (rating !== undefined) fb.rating = rating
  if (review !== undefined) fb.review = review as string
  fb.updatedAt = state.now
  state.feedback.set(o.id, fb)
  const data = { id: fb.id, order_id: o.id, rating: fb.rating, review: fb.review, created_at: iso(fb.createdAt), updated_at: iso(fb.updatedAt) }
  return ok({ data }, existing ? 200 : 201)
}

// ----- account -----

function payment(state: MockState): Reply {
  const spent = [...state.orders.values()].reduce((n, o) => n + o.price, 0)
  return ok({
    data: {
      payment: {
        id: MOCK_USER_ID,
        id_user: MOCK_USER_ID,
        spent: spent / 100,
        income_usd: 0,
        income_now: 0,
        created_at: iso(state.now),
        updated_at: iso(state.now),
        balance: state.balance / 100,
      },
      bonus: null,
    },
  })
}

function checkBalance(state: MockState, req: MockRequest): Reply {
  const errors: Record<string, string[]> = {}
  const cents = price(qone(req, 'price'), errors)
  const countRaw = qone(req, 'count')
  const count = countRaw === undefined ? null : intIn(countRaw, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  if (countRaw === undefined) errors.count = ['The count field is required.']
  else if (count === null) errors.count = ['The count field must be between 1 and 10.']
  if (Object.keys(errors).length) return invalid(errors)
  const total = cents * count!
  const enough = state.balance >= total
  const usage = enough ? total : Math.max(state.balance, 0)
  return ok({
    data: {
      enough,
      lack: fromCents(enough ? 0 : total - Math.max(state.balance, 0)),
      bonus_usage: '0.00',
      bonus_left: '0.00',
      bonus_credit: '0.00',
      balance_usage: fromCents(usage),
      balance_left: fromCents(state.balance - usage),
    },
  })
}

// ----- routing -----

/** Wraps a handler of one order: 404 for an unknown id. */
const withOrder =
  (fn: (state: MockState, req: MockRequest, o: MockOrder) => Reply): Handler =>
  (state, req, [id]) => {
    const o = state.orders.get(id!)
    return o ? fn(state, req, o) : notFound()
  }

export const ROUTES: readonly Route[] = [
  // Client API
  { methods: ['GET'], pattern: /^client\/v1\/balance$/, handler: (s) => ok({ balance: fromCents(s.balance) }) },
  {
    methods: ['GET'],
    pattern: /^client\/v1\/filters$/,
    handler: (s, req) => {
      const offers = inStock(s, queryFilter(req))
      const countries = unique(offers.map((o) => o.country))
      // The backend de-duplicates with array_unique and keeps the keys: reproduce the object form for > 2 countries.
      const geoCountry = countries.length > 2 ? Object.fromEntries(countries.map((c, i) => [String(i * 2), c])) : countries
      return ok({
        geo_country: geoCountry,
        geo_region: unique(offers.map((o) => o.region ?? o.city)),
        geo_city: unique(
          offers.map((o) => ({ geo_city: o.city, geo_country: o.country })),
          (c) => `${c.geo_city}|${c.geo_country}`,
        ),
        geo_operator: unique(
          offers.map((o) => ({ geo_operator: o.operator, geo_country: o.country })),
          (c) => `${c.geo_operator}|${c.geo_country}`,
        ),
        type: unique(offers.map((o) => o.type)),
        protocol: unique(offers.flatMap((o) => o.protocol)),
      })
    },
  },
  {
    methods: ['GET'],
    pattern: /^client\/v1\/tariffs$/,
    handler: (s, req) => {
      const offers = inStock(s, queryFilter(req))
      const items = PERIODS.map((p) => ({ period: p, cents: minPrice(offers, p) }))
      return ok(items.filter((i) => i.cents !== null).map((i) => ({ period: i.period, price: fromCents(i.cents!) })))
    },
  },
  { methods: ['POST'], pattern: /^client\/v1\/order$/, handler: order },
  {
    methods: ['GET'],
    pattern: /^client\/v1\/proxies$/,
    handler: (s, req) => {
      const expired = qone(req, 'expired')
      if (expired !== undefined && expired !== '0' && expired !== '1') return invalid({ expired: ['The selected expired is invalid.'] })
      const list = [...s.orders.values()].filter((o) => (expired === '1' ? !s.active(o) : s.active(o)))
      return ok(list.map(proxyView))
    },
  },
  { methods: ['GET'], pattern: /^client\/v1\/proxies\/(\d+)$/, handler: withOrder((_s, _r, o) => ok(proxyView(o))) },
  { methods: ['PUT'], pattern: /^client\/v1\/proxies\/(\d+)$/, handler: withOrder(updateProxy) },
  { methods: ['POST'], pattern: /^client\/v1\/proxies\/(\d+)\/rotate-city$/, handler: withOrder((s, _r, o) => rotateCity(s, o)) },
  { methods: ['GET'], pattern: /^client\/v1\/proxies\/(\d+)\/fingerprint-profiles$/, handler: withOrder((_s, _r, o) => fingerprintProfiles(o)) },
  { methods: ['PUT'], pattern: /^client\/v1\/proxies\/(\d+)\/fingerprint$/, handler: withOrder(setFingerprint) },
  { methods: ['GET', 'POST', 'PUT'], pattern: /^client\/v1\/rotate$/, handler: rotateByToken, public: true },

  // api/v1: sale
  { methods: ['GET'], pattern: /^v1\/sale\/catalog$/, handler: catalog, public: true },
  {
    methods: ['GET'],
    pattern: /^v1\/sale\/countries$/,
    handler: (s) => ok({ data: unique(s.offers.map((o) => o.country)).sort() }),
    public: true,
  },
  { methods: ['GET'], pattern: /^v1\/sale\/pools$/, handler: pools },
  { methods: ['GET'], pattern: /^v1\/sale\/offer$/, handler: offer },
  { methods: ['POST'], pattern: /^v1\/sale\/order$/, handler: saleOrder },
  { methods: ['POST'], pattern: /^v1\/sale\/batchOrder$/, handler: batchOrder },
  { methods: ['POST'], pattern: /^v1\/sale\/order\/subscriptions$/, handler: subscribe },
  { methods: ['GET'], pattern: /^v1\/deferred-orders$/, handler: deferredOrders },
  { methods: ['POST'], pattern: /^v1\/deferred-orders$/, handler: createDeferredOrder },

  // api/v1: orders
  { methods: ['GET'], pattern: /^v1\/orders\/buyer$/, handler: listOrders },
  { methods: ['PUT'], pattern: /^v1\/orders\/(\d+)$/, handler: withOrder(updateOrder) },
  { methods: ['POST'], pattern: /^v1\/orders\/(\d+)\/rotate$/, handler: withOrder((s, _r, o) => rotateOrder(s, o)) },
  {
    methods: ['GET'],
    pattern: /^v1\/orders\/(\d+)\/credentials$/,
    handler: withOrder((s, _r, o) =>
      s.active(o)
        ? ok({ data: { protocol: o.protocol, host: o.host, port: o.port, login: o.login, password: o.password } })
        : fail(400, 'Order is not on sale'),
    ),
  },
  {
    methods: ['GET'],
    pattern: /^v1\/orders\/(\d+)\/external-ip$/,
    handler: withOrder((s, _r, o) => (s.active(o) ? ok({ ip: `192.0.2.${o.id % 256}` }) : fail(400, 'Order is not on sale'))),
  },
  {
    methods: ['GET'],
    pattern: /^v1\/orders\/(\d+)\/vpn-config$/,
    handler: withOrder((s, _r, o) =>
      s.active(o)
        ? {
            status: 200,
            text: `client\ndev tun\nproto udp\nremote ${o.host} 1194\nauth-user-pass\n`,
            headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Content-Disposition': 'attachment; filename="config.ovpn"' },
          }
        : fail(400, 'Order is not on sale'),
    ),
  },
  { methods: ['POST'], pattern: /^v1\/orders\/(\d+)\/protocol-change$/, handler: withOrder(changeProtocol) },
  { methods: ['POST'], pattern: /^v1\/orders\/(\d+)\/recover$/, handler: withOrder(recover) },
  {
    methods: ['GET'],
    pattern: /^v1\/proxy-recoveries\/(\d+)$/,
    handler: (s, _req, [id]) => {
      const r = s.recoveries.get(id!)
      return r ? ok({ data: recoveryView(r) }) : notFound('ProxyRecovery')
    },
  },
  { methods: ['POST'], pattern: /^v1\/orders\/(\d+)\/feedback$/, handler: withOrder(feedback) },

  // api/v1: account
  { methods: ['GET'], pattern: /^v1\/user\/payment$/, handler: payment },
  { methods: ['GET'], pattern: /^v1\/user\/payment\/check-balance$/, handler: checkBalance },
  { methods: ['GET'], pattern: /^v1\/config\/periods$/, handler: () => ok({ data: [...PERIODS] }) },
  { methods: ['GET'], pattern: /^v1\/config\/fee$/, handler: () => ok({ data: { percent: FEE_PERCENT, min: fromCents(MIN_PRICE) } }) },
]

/** Default body of a status queued by `failNext` without a body. */
export function defaultBody(status: number): unknown {
  const messages: Record<number, string> = {
    400: 'Bad Request',
    401: 'Unauthenticated.',
    403: 'This action is unauthorized.',
    404: 'Order not found.',
    429: 'Too Many Attempts.',
    456: 'Banned',
    500: 'Server Error',
  }
  if (status === 422) return { message: 'The given data was invalid.', errors: {} }
  if (status >= 200 && status < 300) return {}
  return { message: messages[status] ?? 'Error' }
}
