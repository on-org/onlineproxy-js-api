/** MockOnlineProxy through the real client: every operation, every control helper, errors and cooldowns. */
import { describe, expect, it } from 'vitest'
import {
  ApiError,
  AuthError,
  BannedError,
  MockOnlineProxy,
  NotFoundError,
  OnlineProxy,
  RateLimitError,
  TransportError,
  ValidationError,
} from '../src'

async function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a rejection')
    },
    (e: unknown) => e,
  )
}

/** A mock with one DE private proxy bought for a day. */
async function withProxy(options: ConstructorParameters<typeof MockOnlineProxy>[0] = {}) {
  const mock = new MockOnlineProxy(options)
  const client = mock.client()
  const proxy = await client.client.order({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.50' })
  return { mock, client, proxy }
}

describe('MockOnlineProxy: auth and transport', () => {
  it('a missing or wrong token is 401 Unauthenticated. → AuthError', async () => {
    const mock = new MockOnlineProxy()
    for (const apiKey of ['nope', '']) {
      const error = await caught(mock.client({ apiKey }).client.balance())
      expect(error).toBeInstanceOf(AuthError)
      expect(error).toMatchObject({ status: 401, message: 'Unauthenticated.' })
    }
  })

  it('rotate, catalog and countries need no token', async () => {
    const mock = new MockOnlineProxy()
    const anon = mock.client({ apiKey: '' })
    await expect(anon.sale.catalog()).resolves.toHaveLength(2)
    await expect(anon.sale.countries()).resolves.toEqual(['DE', 'US'])
    await expect(anon.client.rotate('t'.repeat(64))).rejects.toMatchObject({ status: 400 })
    await expect(anon.sale.pools()).rejects.toBeInstanceOf(AuthError)
  })

  it('works as the transport of a client built by hand, with any base URL; logs requests', async () => {
    const mock = new MockOnlineProxy({ apiKey: 'k', balance: '5.00' })
    const client = new OnlineProxy({ apiKey: 'k', lang: 'de', fetch: mock.transport })
    await expect(client.client.balance()).resolves.toEqual({ balance: '5.00' })
    await client.client.tariffs({ geoCountry: ['DE'] })
    expect(mock.requests).toEqual([
      { method: 'GET', path: 'client/v1/balance', query: { lang: 'de' }, body: undefined, headers: expect.objectContaining({ authorization: 'Bearer k', accept: 'application/json' }) },
      { method: 'GET', path: 'client/v1/tariffs', query: { 'geo_country[]': ['DE'], lang: 'de' }, body: undefined, headers: expect.any(Object) },
    ])
  })

  it('an unknown route is a non-JSON 404 (TransportError)', async () => {
    const mock = new MockOnlineProxy()
    const res = await mock.transport('https://x.test/api/nope', {})
    expect(res.status).toBe(404)
    await expect(mock.client().orders.recovery(1)).rejects.toBeInstanceOf(NotFoundError)
  })
})

describe('MockOnlineProxy: client API', () => {
  it('filters: values of offers in stock; geo_country with > 2 countries comes as an object and is normalized', async () => {
    const mock = new MockOnlineProxy()
    const client = mock.client()
    expect(await client.client.filters()).toEqual({
      geo_country: ['DE', 'US'],
      geo_region: ['Land Berlin', 'New York'],
      geo_city: [
        { geo_city: 'Berlin', geo_country: 'DE' },
        { geo_city: 'New York', geo_country: 'US' },
      ],
      geo_operator: [
        { geo_operator: 'Vodafone', geo_country: 'DE' },
        { geo_operator: 'Verizon', geo_country: 'US' },
      ],
      type: ['private', 'shared'],
      protocol: ['http', 'socks5'],
    })
    mock.addOffer({ country: 'GB', type: 'shared', operator: 'EE', city: 'London', protocol: ['http'], prices: { 1: '1.00' }, stock: 1 })
    const raw = await (await mock.transport('https://x.test/api/client/v1/filters', { headers: { Authorization: 'Bearer mock-key' } })).json()
    expect(raw.geo_country).toEqual({ 0: 'DE', 2: 'US', 4: 'GB' })
    expect((await client.client.filters()).geo_country).toEqual(['DE', 'US', 'GB'])
    expect((await client.client.filters({ type: ['shared'], protocol: ['socks5'] })).geo_country).toEqual(['US'])
    mock.setStock('US', 'shared', 0)
    expect((await client.client.filters({ type: ['shared'] })).geo_country).toEqual(['GB'])
  })

  it('tariffs: minimum price per period among matching offers', async () => {
    const client = new MockOnlineProxy().client()
    expect(await client.client.tariffs()).toEqual([
      { period: 1, price: '0.90' },
      { period: 7, price: '5.00' },
      { period: 30, price: '18.00' },
    ])
    expect(await client.client.tariffs({ geoCountry: ['DE'] })).toEqual([
      { period: 1, price: '2.50' },
      { period: 7, price: '12.00' },
      { period: 30, price: '40.00' },
    ])
    expect(await client.client.tariffs({ geoCountry: ['FR'] })).toEqual([])
  })

  it('order: 201 Proxy, stock −1, balance −price; deterministic token', async () => {
    const { mock, client, proxy } = await withProxy()
    expect(proxy).toEqual({
      id: 1,
      login: 'user1',
      password: 'pass1',
      protocol: 'http',
      host: 'proxy1.mock.invalid',
      port: 10001,
      geo_country: 'DE',
      geo_city: 'Berlin',
      geo_operator: 'Vodafone',
      private: true,
      rotate_ip_url: `https://onlineproxy.io/api/client/v1/rotate?token=t${'1'.padStart(63, '0')}`,
      rotate_ip_freq: 0,
      rotate_ip_freq_options: null,
      city_rotation: true,
      rotate_city_freq: 0,
      start_at: '2026-01-01T00:00:00.000000Z',
      stop_at: '2026-01-02T00:00:00.000000Z',
    })
    expect(mock.balance()).toBe('97.50')
    await expect(client.client.balance()).resolves.toEqual({ balance: '97.50' })
    expect(mock.orders()).toHaveLength(1)
    const socks = await client.client.order({ filters: { geoCountry: ['US'], protocol: ['socks5'] }, period: 7, price: '5.00' })
    expect(socks).toMatchObject({ protocol: 'socks5', private: false, city_rotation: false })
  })

  it('order: 422 for missing/invalid period and price, 400 for a wrong price, no stock or low balance', async () => {
    const mock = new MockOnlineProxy({ balance: '1.00' })
    const client = mock.client()
    const invalid = await caught(client.client.order({ period: 0, price: '1' } as never))
    expect(invalid).toBeInstanceOf(ValidationError)
    expect(invalid).toMatchObject({ errors: { period: ['The selected period is invalid.'] } })
    const missing = await caught(client.client.order({} as never))
    expect(missing).toMatchObject({ message: 'The period field is required. (and 1 more error)', errors: { period: expect.any(Array), price: expect.any(Array) } })
    await expect(client.client.order({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.40' })).rejects.toMatchObject({
      status: 400,
      message: 'No proxies available to order',
    })
    await expect(client.client.order({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.50' })).rejects.toMatchObject({
      status: 400,
      message: 'Low Balance',
    })
    mock.setBalance('100.00')
    mock.setStock('DE', 'private', 0)
    await expect(client.client.order({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.50' })).rejects.toMatchObject({ status: 400 })
  })

  it('proxies, proxy, expire, advanceClock: active vs finished', async () => {
    const { mock, client, proxy } = await withProxy()
    expect((await client.client.proxies()).map((p) => p.id)).toEqual([proxy.id])
    await expect(client.client.proxies({ expired: true })).resolves.toEqual([])
    mock.advanceClock(86_400)
    await expect(client.client.proxies()).resolves.toEqual([])
    expect((await client.client.proxies({ expired: true })).map((p) => p.id)).toEqual([proxy.id])
    await expect(client.client.proxy(proxy.id)).resolves.toMatchObject({ id: proxy.id })
    await expect(client.client.proxy(99)).rejects.toMatchObject({ name: 'NotFoundError', message: 'Order not found.' })

    const second = await client.client.order({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.50' })
    mock.expire(second.id)
    await expect(client.client.proxies()).resolves.toEqual([])
    expect(() => mock.expire(99)).toThrow()
  })

  it('updateProxy: values change; 422 above 60 or an unsupported city rotation; 400 when expired', async () => {
    const { mock, client, proxy } = await withProxy()
    await expect(client.client.updateProxy(proxy.id, { rotateIpFreq: 5, rotateCityFreq: 2 })).resolves.toMatchObject({
      rotate_ip_freq: 5,
      rotate_city_freq: 2,
    })
    await expect(client.client.updateProxy(proxy.id, { rotateIpFreq: 61 })).rejects.toMatchObject({
      errors: { rotate_ip_freq: ['The rotate ip freq must not be greater than 60.'] },
    })
    const shared = await client.client.order({ filters: { geoCountry: ['US'] }, period: 1, price: '0.90' })
    await expect(client.client.updateProxy(shared.id, { rotateCityFreq: 8 })).rejects.toBeInstanceOf(ValidationError)
    mock.expire(proxy.id)
    await expect(client.client.updateProxy(proxy.id, { rotateIpFreq: 0 })).rejects.toMatchObject({ status: 400, message: 'Proxy expired.' })
  })

  it('rotateCity: 202, again within 180 s → 429 with retryAfter, then allowed after advanceClock', async () => {
    const { mock, client, proxy } = await withProxy()
    await expect(client.client.rotateCity(proxy.id)).resolves.toBe(true)
    mock.advanceClock(30)
    const error = await caught(client.client.rotateCity(proxy.id))
    expect(error).toBeInstanceOf(RateLimitError)
    expect(error).toMatchObject({ retryAfter: 150, message: 'Too many attempts. Try again in 150 seconds.' })
    mock.advanceClock(150)
    await expect(client.client.rotateCity(proxy.id)).resolves.toBe(true)
    const shared = await client.client.order({ filters: { geoCountry: ['US'] }, period: 1, price: '0.90' })
    await expect(client.client.rotateCity(shared.id)).rejects.toMatchObject({ status: 400 })
  })

  it('fingerprint: profiles, set, reset with null, 422 for an unknown value, 400 for a shared proxy', async () => {
    const { client, proxy } = await withProxy()
    const { profiles, current } = await client.client.fingerprintProfiles(proxy.id)
    expect(current).toBeNull()
    expect(profiles).toContain('Linux')
    await expect(client.client.setFingerprint(proxy.id, 'Linux')).resolves.toBe(true)
    await expect(client.client.fingerprintProfiles(proxy.id)).resolves.toMatchObject({ current: 'Linux' })
    await expect(client.client.setFingerprint(proxy.id, 'BeOS')).rejects.toMatchObject({
      name: 'ValidationError',
      errors: { fingerprint: ['Invalid fingerprint value.'] },
    })
    await expect(client.client.setFingerprint(proxy.id, null)).resolves.toBe(true)
    await expect(client.client.fingerprintProfiles(proxy.id)).resolves.toMatchObject({ current: null })
    const shared = await client.client.order({ filters: { geoCountry: ['US'] }, period: 1, price: '0.90' })
    await expect(client.client.fingerprintProfiles(shared.id)).rejects.toMatchObject({ status: 400, message: "Provider doesn't support fingerprint." })
    await expect(client.client.setFingerprint(shared.id, null)).rejects.toMatchObject({ status: 400 })
    await expect(client.client.setFingerprint(shared.id, 'Linux')).rejects.toMatchObject({ status: 422 })
  })

  it('rotate by token: 202; 429 within 120 s; 400 unknown or expired; 422 missing', async () => {
    const { mock, client, proxy } = await withProxy()
    await expect(client.client.rotate(proxy.rotate_ip_url!)).resolves.toBe(true)
    expect(mock.requests.at(-1)?.headers.authorization).toBeUndefined()
    mock.advanceClock(119)
    await expect(client.client.rotate(proxy.rotate_ip_url!)).rejects.toMatchObject({
      name: 'RateLimitError',
      retryAfter: 1,
      message: 'Too many attempts. Try again in 1 seconds.',
    })
    mock.advanceClock(1)
    await expect(client.client.rotate(proxy.rotate_ip_url!)).resolves.toBe(true)
    await expect(client.client.rotate('u'.repeat(64))).rejects.toMatchObject({ status: 400, message: "Proxy expired or doesn't exist." })
    await expect(client.client.rotate('')).rejects.toMatchObject({ status: 422, errors: { token: ['The token field is required.'] } })
    mock.expire(proxy.id)
    mock.advanceClock(200)
    await expect(client.client.rotate(proxy.rotate_ip_url!)).rejects.toMatchObject({ status: 400 })
  })
})

describe('MockOnlineProxy: sale', () => {
  it('catalog: shared then private, periods 1/7/30, null when out of stock', async () => {
    const mock = new MockOnlineProxy()
    const [de, us] = await mock.client().sale.catalog()
    expect(de).toEqual({
      country: 'DE',
      types: [
        { type: 'shared', price: null },
        { type: 'private', price: '2.50' },
      ],
      periods: [
        { period: 1, types: [{ type: 'shared', price: null }, { type: 'private', price: '2.50' }] },
        { period: 7, types: [{ type: 'shared', price: null }, { type: 'private', price: '12.00' }] },
        { period: 30, types: [{ type: 'shared', price: null }, { type: 'private', price: '40.00' }] },
      ],
    })
    expect(us?.types).toEqual([
      { type: 'shared', price: '0.90' },
      { type: 'private', price: null },
    ])
  })

  it('pools: one item per period, country, type and price with the stock', async () => {
    const client = new MockOnlineProxy().client()
    expect(await client.sale.pools({ geoCountry: ['DE'] }, { period: 7 })).toEqual([
      { filters: { geo_country: 'DE', type: 'private' }, count: 5, price: '12.00', period: 7 },
    ])
    expect(await client.sale.pools()).toHaveLength(6)
    expect(await client.sale.pools(undefined, { cityRotation: true })).toHaveLength(3)
  })

  it('offer: characteristics; 400 when the stock is short; 422 for a bad count', async () => {
    const client = new MockOnlineProxy().client()
    expect(await client.sale.offer({ filters: { type: 'private' }, period: 1, price: '2.50', count: 5 })).toEqual({
      geo_city: ['Berlin'],
      geo_operator: ['Vodafone'],
      rotate: { configurable: true, freq: null },
      network: ['4g'],
      vpn: false,
      fingerprint_supported: true,
    })
    await expect(client.sale.offer({ filters: { type: 'private' }, period: 1, price: '2.50', count: 6 })).rejects.toMatchObject({ status: 400 })
    await expect(client.sale.offer({ filters: { type: 'private' }, period: 1, price: '2.50', count: 11 })).rejects.toMatchObject({
      status: 422,
      errors: { count: expect.any(Array) },
    })
  })

  it('orderMany: Order at the pool price; 400 for another price or low funds; 422 for a showcase proxy', async () => {
    const mock = new MockOnlineProxy({ balance: '3.00' })
    const client = mock.client()
    const order = await client.sale.orderMany({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.50' })
    expect(order).toMatchObject({ id: 1, price: '2.50', fee: '0.75', income: '1.75', ip_version: 'IPv4', geo_region: 'Land Berlin', batch_order_id: null })
    expect(mock.balance()).toBe('0.50')
    await expect(client.sale.orderMany({ period: 1, price: '2.49' })).rejects.toMatchObject({ message: 'No proxies available to order' })
    await expect(client.sale.orderMany({ period: 1, price: '2.50' })).rejects.toMatchObject({ message: 'Insufficient funds.' })
    await expect(client.sale.orderMany({ period: 1, price: '2.50', proxyId: 1, referrerShopId: 'x' })).rejects.toMatchObject({
      status: 422,
      errors: { proxy_id: ['The proxy_id is invalid.'] },
    })
  })

  it('batchOrder: all or nothing; created orders carry batch_order_id', async () => {
    const mock = new MockOnlineProxy()
    const client = mock.client()
    const batch = await client.sale.batchOrder({ filters: { geoCountry: ['US'] }, period: 1, price: '0.90', count: 3 })
    expect(batch).toMatchObject({ id: 1, count: 3, status: 'new', price: '0.90', filters: { geo_country: ['US'], type: [], city_rotation: false } })
    expect(mock.orders().map((o) => o.batchOrderId)).toEqual([1, 1, 1])
    expect(mock.balance()).toBe('97.30')
    await expect(client.sale.batchOrder({ period: 1, price: '0.90', count: 3 })).rejects.toMatchObject({ status: 400 })
    expect(mock.orders()).toHaveLength(3)
    const page = await client.orders.list()
    expect(page.data.map((o) => o.batch_order_id)).toEqual([1, 1, 1])
  })

  it('subscribe: 201, an identical one 200, 400 while in stock, 429 at 25', async () => {
    const mock = new MockOnlineProxy()
    const client = mock.client()
    await expect(client.sale.subscribe({ filters: { geoCountry: ['DE'] }, email: 'me@example.com' })).rejects.toMatchObject({
      status: 400,
      message: 'Proxy in stock',
    })
    mock.setStock('DE', 'private', 0)
    const sub = await client.sale.subscribe({ filters: { geoCountry: ['DE'] }, period: 7, email: 'me@example.com' })
    expect(sub).toMatchObject({ email: 'me@example.com', period: 7, satisfied_at: null, filters: { geo_country: ['DE'] } })
    await expect(client.sale.subscribe({ filters: { geoCountry: ['DE'] }, period: 7, email: 'me@example.com' })).resolves.toEqual(sub)
    for (let i = 1; i < 25; i++) await client.sale.subscribe({ filters: { geoCountry: ['DE'] }, email: `u${i}@example.com` })
    const error = await caught(client.sale.subscribe({ filters: { geoCountry: ['DE'] }, email: 'last@example.com' }))
    expect(error).toMatchObject({ name: 'RateLimitError', retryAfter: null })
    await expect(client.sale.subscribe({ email: 'not-an-email' })).rejects.toBeInstanceOf(ValidationError)
  })

  it('deferred orders: create (no debit), list, filter by status and recent', async () => {
    const mock = new MockOnlineProxy({ balance: '0.00' })
    const client = mock.client()
    const deferred = await client.sale.createDeferredOrder({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.50' })
    expect(deferred).toMatchObject({ status: 'new', price: '2.50', order_id: null, filters: { geo_country: ['DE'] } })
    expect(mock.balance()).toBe('0.00')
    await expect(client.sale.deferredOrders()).resolves.toEqual([deferred])
    await expect(client.sale.deferredOrders({ status: 'success' })).resolves.toEqual([])
    mock.advanceClock(31 * 60)
    await expect(client.sale.deferredOrders({ recent: true })).resolves.toEqual([])
    await expect(client.sale.createDeferredOrder({ period: 1, price: '9.99' })).rejects.toMatchObject({ status: 400 })
  })
})

describe('MockOnlineProxy: orders', () => {
  it('list: newest first, 15 per page, links and meta; from/to filter', async () => {
    const mock = new MockOnlineProxy({ balance: '1000.00', offers: [{ country: 'DE', type: 'private', operator: 'O2', city: 'Munich', protocol: ['http'], prices: { 1: '1.00' }, stock: 20 }] })
    const client = mock.client()
    for (let i = 0; i < 16; i++) {
      await client.client.order({ period: 1, price: '1.00' })
      mock.advanceClock(60)
    }
    const first = await client.orders.list()
    expect(first.data).toHaveLength(15)
    expect(first.data[0]!.id).toBe(16)
    expect(first.meta).toMatchObject({ current_page: 1, last_page: 2, from: 1, to: 15, total: 16, per_page: 15 })
    expect(first.links.next).toBe('https://onlineproxy.io/api/v1/orders/buyer?page=2')
    const second = await client.orders.list({ page: 2 })
    expect(second.data.map((o) => o.id)).toEqual([1])
    const empty = await client.orders.list({ page: 3 })
    expect(empty.meta).toMatchObject({ from: null, to: null })
    const window = await client.orders.list({ from: '2026-01-01T00:01:00Z', to: '2026-01-01T00:02:00Z' })
    expect(window.data.map((o) => o.id)).toEqual([3, 2])
  })

  it('update: rotation and prolong_period; 422 for an unavailable period; 400 when expired', async () => {
    const { mock, client, proxy } = await withProxy()
    const order = await client.orders.update(proxy.id, { rotateIpFreq: 10, prolongPeriod: 7 })
    expect(order).toMatchObject({ rotate_ip_freq: 10, prolong_period: 7 })
    await expect(client.orders.update(proxy.id, { prolongPeriod: null })).resolves.toMatchObject({ prolong_period: null })
    await expect(client.orders.update(proxy.id, { prolongPeriod: 14 })).rejects.toMatchObject({
      errors: { prolong_period: ['The selected renewal period is not available.'] },
    })
    mock.expire(proxy.id)
    await expect(client.orders.update(proxy.id, {})).rejects.toMatchObject({ status: 400, message: 'Proxy expired.' })
  })

  it('rotate: 202 with rotate_ip_available_in; 429 within 60 s; ip_rotated_at set', async () => {
    const { mock, client, proxy } = await withProxy()
    await expect(client.orders.rotate(proxy.id)).resolves.toEqual({ rotate_ip_available_in: 60 })
    mock.advanceClock(59)
    await expect(client.orders.rotate(proxy.id)).rejects.toMatchObject({ name: 'RateLimitError', retryAfter: 1 })
    mock.advanceClock(1)
    await expect(client.orders.rotate(proxy.id)).resolves.toEqual({ rotate_ip_available_in: 60 })
    const [listed] = (await client.orders.list()).data
    expect(listed?.ip_rotated_at).toBe('2026-01-01T00:01:00.000000Z')
  })

  it('credentials, externalIp and vpnConfig; 400 once expired', async () => {
    const { mock, client, proxy } = await withProxy()
    await expect(client.orders.credentials(proxy.id)).resolves.toEqual({
      protocol: 'http',
      host: 'proxy1.mock.invalid',
      port: 10001,
      login: 'user1',
      password: 'pass1',
    })
    await expect(client.orders.externalIp(proxy.id)).resolves.toEqual({ ip: '192.0.2.1' })
    const vpn = await client.orders.vpnConfig(proxy.id)
    expect(vpn.contentType).toBe('text/plain')
    expect(vpn.filename).toBe('config.ovpn')
    expect(new TextDecoder().decode(vpn.bytes)).toContain('remote proxy1.mock.invalid')
    mock.expire(proxy.id)
    for (const call of [client.orders.credentials(proxy.id), client.orders.externalIp(proxy.id), client.orders.vpnConfig(proxy.id)]) {
      await expect(call).rejects.toMatchObject({ status: 400, message: 'Order is not on sale' })
    }
    await expect(client.orders.vpnConfig(99)).rejects.toBeInstanceOf(NotFoundError)
  })

  it('changeProtocol: 201 with changes; 422 for the same protocol; 400 after two changes', async () => {
    const { client, proxy } = await withProxy()
    const change = await client.orders.changeProtocol(proxy.id, 'socks5')
    expect(change).toMatchObject({ order_id: proxy.id, changes: { protocol: { from: 'http', to: 'socks5' }, port: { from: 10001, to: 20001 } } })
    await expect(client.orders.credentials(proxy.id)).resolves.toMatchObject({ protocol: 'socks5', port: 20001 })
    await expect(client.orders.changeProtocol(proxy.id, 'socks5')).rejects.toBeInstanceOf(ValidationError)
    await client.orders.changeProtocol(proxy.id, 'http')
    await expect(client.orders.changeProtocol(proxy.id, 'socks5')).rejects.toMatchObject({ status: 400, message: 'Protocol change is not available.' })
  })

  it('recover and recovery: success at once; 400 for a shared proxy; 404 unknown recovery', async () => {
    const { client, proxy } = await withProxy()
    const recovery = await client.orders.recover(proxy.id, { replaceAllowed: true })
    expect(recovery).toMatchObject({ order_id: proxy.id, replace_allowed: true, status: 'success', available_in: 0 })
    await expect(client.orders.recovery(recovery.id)).resolves.toEqual(recovery)
    await expect(client.orders.recovery(999)).rejects.toMatchObject({ name: 'NotFoundError', message: 'ProxyRecovery not found.' })
    const shared = await client.client.order({ filters: { geoCountry: ['US'] }, period: 1, price: '0.90' })
    await expect(client.orders.recover(shared.id, { replaceAllowed: false })).rejects.toMatchObject({ status: 400, message: 'Recovery is not supported.' })
  })

  it('feedback: 201 first, then an update keeps omitted fields; 422 for a short review', async () => {
    const { mock, client, proxy } = await withProxy()
    const created = await client.orders.feedback(proxy.id, { rating: true })
    expect(created).toMatchObject({ order_id: proxy.id, rating: true, review: null })
    const updated = await client.orders.feedback(proxy.id, { review: 'Works fine' })
    expect(updated).toMatchObject({ id: created.id, rating: true, review: 'Works fine' })
    const raw = await mock.transport(`https://x.test/api/v1/orders/${proxy.id}/feedback`, {
      method: 'POST',
      headers: { Authorization: 'Bearer mock-key' },
      body: JSON.stringify({ rating: false }),
    })
    expect(raw.status).toBe(200)
    await expect(client.orders.feedback(proxy.id, { review: 'no' })).rejects.toMatchObject({ status: 422 })
  })
})

describe('MockOnlineProxy: account', () => {
  it('payment: numbers; checkBalance; periods; fee', async () => {
    const { client } = await withProxy()
    await expect(client.account.payment()).resolves.toMatchObject({ payment: { balance: 97.5, spent: 2.5 }, bonus: null })
    await expect(client.account.checkBalance('40.00', 3)).resolves.toEqual({
      enough: false,
      lack: '22.50',
      bonus_usage: '0.00',
      bonus_left: '0.00',
      bonus_credit: '0.00',
      balance_usage: '97.50',
      balance_left: '0.00',
    })
    await expect(client.account.checkBalance('1.00', 2)).resolves.toMatchObject({ enough: true, balance_usage: '2.00', balance_left: '95.50' })
    await expect(client.account.checkBalance('1.00', 11)).rejects.toBeInstanceOf(ValidationError)
    await expect(client.account.periods()).resolves.toEqual([1, 7, 14, 30])
    await expect(client.account.fee()).resolves.toEqual({ percent: 30, min: '0.30' })
  })
})

describe('MockOnlineProxy: control API', () => {
  it('failNext: status with default bodies, a path filter, 429 Retry-After 60, 456, billing 200 {"error"}', async () => {
    const mock = new MockOnlineProxy()
    const client = mock.client()
    mock.failNext(401)
    await expect(client.client.balance()).rejects.toMatchObject({ name: 'AuthError', message: 'Unauthenticated.' })
    mock.failNext(404)
    await expect(client.client.balance()).rejects.toBeInstanceOf(NotFoundError)
    mock.failNext(422, { message: 'Bad.', errors: { period: ['Bad.'] } })
    await expect(client.client.balance()).rejects.toMatchObject({ name: 'ValidationError', errors: { period: ['Bad.'] } })
    mock.failNext(429)
    await expect(client.client.balance()).rejects.toMatchObject({ name: 'RateLimitError', retryAfter: 60, message: 'Too Many Attempts.' })
    mock.failNext(456)
    await expect(client.client.balance()).rejects.toBeInstanceOf(BannedError)
    mock.failNext(400, { message: 'Nope' })
    await expect(client.client.balance()).rejects.toMatchObject({ status: 400, message: 'Nope' })

    mock.failNext(200, { error: 'WARNING_LOW_BALANCE' }, { path: 'v1/sale/order' })
    await expect(client.client.balance()).resolves.toEqual({ balance: '100.00' })
    const billing = await caught(client.sale.orderMany({ period: 1, price: '2.50' }))
    expect(billing?.constructor).toBe(ApiError)
    expect(billing).toMatchObject({ status: 200, message: 'WARNING_LOW_BALANCE' })
    expect(mock.orders()).toEqual([])
  })

  it('failNextTransport: a non-JSON body → TransportError, once', async () => {
    const mock = new MockOnlineProxy()
    const client = mock.client()
    mock.failNextTransport()
    await expect(client.client.balance()).rejects.toMatchObject({ name: 'TransportError', status: 502 })
    mock.failNextTransport({ status: 503, path: 'v1/config/fee' })
    await expect(client.client.balance()).resolves.toBeDefined()
    const error = await caught(client.account.fee())
    expect(error).toBeInstanceOf(TransportError)
    expect(error).toMatchObject({ status: 503 })
    await expect(client.account.fee()).resolves.toBeDefined()
  })

  it('setBalance / balance; addOffer; setStock throws for an unknown offer; options validated', async () => {
    const mock = new MockOnlineProxy()
    mock.setBalance('0.50')
    expect(mock.balance()).toBe('0.50')
    expect(() => mock.setBalance('1.234')).toThrow(TypeError)
    expect(() => mock.setStock('FR', 'private', 1)).toThrow()
    expect(() => mock.advanceClock(-1)).toThrow(RangeError)
    expect(() => new MockOnlineProxy({ balance: 'x' })).toThrow(TypeError)
    expect(() => new MockOnlineProxy({ clock: 'nope' })).toThrow(TypeError)
    mock.addOffer({ country: 'FR', type: 'shared', operator: 'Orange', city: 'Paris', protocol: ['http'], prices: { 14: '0.40' }, stock: 1 })
    await expect(mock.client().client.tariffs({ geoCountry: ['FR'] })).resolves.toEqual([{ period: 14, price: '0.40' }])
  })

  it('clock option sets the start; reset restores balance, offers, clock and clears orders and logs', async () => {
    const mock = new MockOnlineProxy({ clock: '2030-05-01T12:00:00Z' })
    const client = mock.client()
    const proxy = await client.client.order({ filters: { geoCountry: ['DE'] }, period: 7, price: '12.00' })
    expect(proxy).toMatchObject({ start_at: '2030-05-01T12:00:00.000000Z', stop_at: '2030-05-08T12:00:00.000000Z' })
    mock.advanceClock(100)
    mock.failNext(500)
    mock.reset()
    expect(mock.orders()).toEqual([])
    expect(mock.requests).toEqual([])
    expect(mock.balance()).toBe('100.00')
    await expect(client.client.balance()).resolves.toEqual({ balance: '100.00' })
    const again = await client.client.order({ filters: { geoCountry: ['DE'] }, period: 7, price: '12.00' })
    expect(again).toMatchObject({ id: 1, start_at: '2030-05-01T12:00:00.000000Z' })
  })

  it('orders() returns copies', async () => {
    const { mock, proxy } = await withProxy()
    const [copy] = mock.orders()
    copy!.stopAt = 0
    expect(mock.orders()[0]!.stopAt).toBeGreaterThan(0)
    expect(copy!.id).toBe(proxy.id)
  })
})
