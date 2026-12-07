import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import OnlineProxyDefault, {
  ApiError,
  AuthError,
  BannedError,
  NotFoundError,
  OnlineProxy,
  OnlineProxyError,
  RateLimitError,
  TransportError,
  ValidationError,
  VERSION,
} from '../src'
import { fakeClient, fixture, path, query } from './helpers'

async function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a rejection')
    },
    (e: unknown) => e,
  )
}

describe('client options and encoding', () => {
  it('default export is the client class', () => {
    expect(OnlineProxyDefault).toBe(OnlineProxy)
  })

  it('VERSION matches package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
    expect(VERSION).toBe(pkg.version)
  })

  it('sends the token as a Bearer header, Accept and User-Agent; no lang unless set', async () => {
    const { client, last } = fakeClient([{ json: fixture('get_api_client_v1_balance_200') }])
    await client.client.balance()
    const call = last()
    expect(call.headers.Authorization).toBe('Bearer test-key')
    expect(call.headers.Accept).toBe('application/json')
    expect(call.headers['User-Agent']).toBe(`onlineproxy-js-api/${VERSION}`)
    expect(call.headers['Content-Type']).toBeUndefined()
    expect(query(call)).toEqual([])
  })

  it('applies lang and a base URL without trailing slash', async () => {
    const { client, last } = fakeClient([{ json: { balance: '1.00' } }], { baseUrl: 'https://api.test/api', lang: 'ru' })
    await client.client.balance()
    const { url } = last()
    expect(url.origin + url.pathname).toBe('https://api.test/api/client/v1/balance')
    expect(query(last())).toEqual([['lang', 'ru']])
  })

  it('sends no Authorization header without a token', async () => {
    const { client, last } = fakeClient([{ json: { balance: '1.00' } }], { apiKey: undefined })
    await client.client.balance()
    expect(last().headers.Authorization).toBeUndefined()
  })

  it('uses https://onlineproxy.io/api/ by default', async () => {
    const { client, last } = fakeClient([{ json: { balance: '1.00' } }], { baseUrl: undefined })
    await client.client.balance()
    expect(last().url.href).toBe('https://onlineproxy.io/api/client/v1/balance')
  })

  it('encodes lists with brackets, booleans as 1/0 and nested filters; omits empty values', async () => {
    const { client, calls } = fakeClient([{ json: { data: [] } }, { json: fixture('get_api_v1_sale_offer_200') }])
    await client.sale.pools({ geoCountry: ['US', 'DE'], type: [], protocol: ['http'] }, { cityRotation: false })
    expect(query(calls[0]!)).toEqual([
      ['geo_country[]', 'US'],
      ['geo_country[]', 'DE'],
      ['protocol[]', 'http'],
      ['city_rotation', '0'],
    ])
    await client.sale.offer({ filters: { type: 'shared', geoCountry: ['US'], cityRotation: true }, period: 7, price: '1.50', count: 3 })
    expect(query(calls[1]!)).toEqual([
      ['filters[geo_country][]', 'US'],
      ['filters[city_rotation]', '1'],
      ['filters[type]', 'shared'],
      ['period', '7'],
      ['price', '1.50'],
      ['count', '3'],
    ])
  })

  it('rejects a non-integer path id before sending', async () => {
    const { client, calls } = fakeClient([])
    await expect(client.client.proxy(1.5)).rejects.toBeInstanceOf(TypeError)
    await expect(client.orders.rotate(0)).rejects.toBeInstanceOf(TypeError)
    expect(calls).toEqual([])
  })
})

describe('response handling', () => {
  it('401 → AuthError with the server message', async () => {
    const { client } = fakeClient([{ status: 401, json: fixture('get_api_client_v1_balance_anon_401') }])
    const error = await caught(client.client.balance())
    expect(error).toBeInstanceOf(AuthError)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toBeInstanceOf(OnlineProxyError)
    expect(error).toMatchObject({ status: 401, message: 'Unauthenticated.', errors: {}, body: { message: 'Unauthenticated.' } })
  })

  it('403 → AuthError', async () => {
    const { client } = fakeClient([{ status: 403, json: { message: 'This action is unauthorized.' } }])
    await expect(client.client.proxy(1)).rejects.toBeInstanceOf(AuthError)
  })

  it('404 → NotFoundError', async () => {
    const { client } = fakeClient([{ status: 404, json: fixture('get_api_v1_proxy-recoveries_proxy_recovery_404') }])
    const error = await caught(client.orders.recovery(9))
    expect(error).toBeInstanceOf(NotFoundError)
    expect(error).toMatchObject({ status: 404, message: 'ProxyRecovery not found.' })
  })

  it('422 → ValidationError with errors', async () => {
    const body = fixture<{ errors: Record<string, string[]> }>('get_api_v1_sale_offer_422')
    const { client } = fakeClient([{ status: 422, json: body }])
    const error = await caught(client.sale.offer({ filters: { type: 'shared' }, period: 1, price: '1.00', count: 1 }))
    expect(error).toBeInstanceOf(ValidationError)
    expect(error).toMatchObject({ status: 422, errors: body.errors })
    expect((error as ValidationError).errors['filters.type']).toEqual(['The filters.type field is required.'])
  })

  it('429 → RateLimitError with retryAfter from Retry-After, null without the header', async () => {
    const { client } = fakeClient([
      { status: 429, json: fixture('post_api_client_v1_rotate_flow_429'), headers: { 'Retry-After': '120' } },
      { status: 429, json: { message: 'The limit of 25 active subscriptions has been reached' } },
    ])
    const first = await caught(client.client.rotate('t'.repeat(64)))
    expect(first).toBeInstanceOf(RateLimitError)
    expect(first).toMatchObject({ status: 429, retryAfter: 120, message: 'Too many attempts. Try again in 120 seconds.' })
    const second = await caught(client.sale.subscribe({ email: 'a@b.c' }))
    expect(second).toMatchObject({ status: 429, retryAfter: null })
  })

  it('456 → BannedError', async () => {
    const { client } = fakeClient([{ status: 456, json: { message: 'Banned' } }])
    const error = await caught(client.client.balance())
    expect(error).toBeInstanceOf(BannedError)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 456, message: 'Banned' })
  })

  it('400 and 500 → ApiError; a body without message gets the HTTP reason', async () => {
    const { client } = fakeClient([
      { status: 400, json: fixture('get_api_client_v1_rotate_anon_400') },
      { status: 500, json: {} },
    ])
    const first = await caught(client.client.rotate('t'.repeat(64)))
    expect(first?.constructor).toBe(ApiError)
    expect(first).toMatchObject({ status: 400, message: "Proxy expired or doesn't exist." })
    await expect(client.client.balance()).rejects.toMatchObject({ status: 500, message: 'Internal Server Error' })
  })

  it('billing quirk: HTTP 200 {"error"} → ApiError with status 200', async () => {
    const { client } = fakeClient([{ json: { error: 'Payment not found!' } }, { json: { error: 'WARNING_LOW_BALANCE' } }])
    const error = await caught(client.sale.orderMany({ period: 1, price: '1.00' }))
    expect(error?.constructor).toBe(ApiError)
    expect(error).toMatchObject({ status: 200, message: 'Payment not found!', errors: {}, body: { error: 'Payment not found!' } })
    await expect(client.account.checkBalance('1.00', 1)).rejects.toMatchObject({ status: 200, message: 'WARNING_LOW_BALANCE' })
  })

  it('a non-JSON body → TransportError with status and body excerpt', async () => {
    const html = `<html>${'x'.repeat(600)}</html>`
    const { client } = fakeClient([{ status: 502, raw: html }, { status: 200, raw: '<html>ok</html>' }])
    const error = await caught(client.client.balance())
    expect(error).toBeInstanceOf(TransportError)
    expect(error).toMatchObject({ status: 502, body: html.slice(0, 500) })
    await expect(client.client.balance()).rejects.toMatchObject({ name: 'TransportError', status: 200 })
  })

  it('a network failure → TransportError without status', async () => {
    const { client } = fakeClient([new TypeError('fetch failed')])
    await expect(client.client.balance()).rejects.toMatchObject({
      name: 'TransportError',
      status: null,
      message: 'Network error: fetch failed',
    })
  })

  it('aborts after the default 30 s timeout and raises TransportError', async () => {
    vi.useFakeTimers()
    try {
      const fetch = (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        })
      const client = new OnlineProxy({ apiKey: 'k', fetch })
      const pending = expect(client.client.balance()).rejects.toMatchObject({
        name: 'TransportError',
        status: null,
        message: 'Request timed out after 30000 ms',
      })
      await vi.advanceTimersByTimeAsync(29_999)
      await vi.advanceTimersByTimeAsync(1)
      await pending
    } finally {
      vi.useRealTimers()
    }
  })

  it('204 → no body parsing', async () => {
    const { client, last } = fakeClient([{ status: 204 }])
    await expect(client.client.setFingerprint(5, null)).resolves.toBe(true)
    expect(path(last())).toBe('client/v1/proxies/5/fingerprint')
  })
})
