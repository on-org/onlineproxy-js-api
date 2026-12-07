/**
 * Opt-in integration test against a LOCAL backend, read-only calls only. Skipped unless both are set:
 *   ONLINEPROXY_IT_BASE=http://onlinesim-mobile-proxy-reseller.test/api/  ONLINEPROXY_IT_KEY=<token>
 * A non-local host is refused.
 */
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { describe, expect, it } from 'vitest'
import { AuthError, OnlineProxy } from '../src'
import type { FetchLike } from '../src'

const BASE = process.env.ONLINEPROXY_IT_BASE
const KEY = process.env.ONLINEPROXY_IT_KEY
const enabled = Boolean(BASE && KEY)

if (enabled) {
  const host = new URL(BASE!).hostname
  if (!(host === 'localhost' || host === '127.0.0.1' || host.endsWith('.test') || host.endsWith('.localhost'))) {
    throw new Error(`refusing non-local integration host ${host}`)
  }
}

/** Test-only transport: local backends use a self-signed certificate. Not part of the SDK API. */
const insecureFetch: FetchLike = (input, init) =>
  new Promise((resolve, reject) => {
    const request = input.startsWith('https:') ? httpsRequest : httpRequest
    const req = request(
      input,
      { method: init.method, headers: init.headers as Record<string, string>, rejectUnauthorized: false, signal: init.signal ?? undefined },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const headers = new Headers()
          for (const [k, v] of Object.entries(res.headers)) if (typeof v === 'string') headers.set(k, v)
          resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 0, headers }))
        })
        res.on('error', reject)
      },
    )
    req.on('error', reject)
    if (typeof init.body === 'string') req.write(init.body)
    req.end()
  })

const client = new OnlineProxy({ apiKey: KEY, baseUrl: BASE, fetch: insecureFetch })

describe.skipIf(!enabled)('integration: read-only', { timeout: 30_000 }, () => {
  it('client.balance', async () => {
    expect((await client.client.balance()).balance).toMatch(/^-?\d+\.\d{2}$/)
  })

  it('client.filters: every list is an array', async () => {
    for (const value of Object.values(await client.client.filters())) expect(Array.isArray(value)).toBe(true)
  })

  it('client.tariffs', async () => {
    for (const t of await client.client.tariffs()) expect(t.price).toMatch(/^\d+\.\d{2}$/)
  })

  it('client.proxies', async () => {
    expect(Array.isArray(await client.client.proxies())).toBe(true)
  })

  it('orders.list', async () => {
    const page = await client.orders.list()
    expect(page.meta.per_page).toBe(15)
  })

  it('account.payment, periods, fee', async () => {
    expect(await client.account.payment()).toHaveProperty('payment')
    expect(Array.isArray(await client.account.periods())).toBe(true)
    expect(typeof (await client.account.fee()).percent).toBe('number')
  })

  it('sale.catalog and sale.countries (no token)', async () => {
    const anon = new OnlineProxy({ baseUrl: BASE, fetch: insecureFetch })
    expect(Array.isArray(await anon.sale.catalog())).toBe(true)
    expect(Array.isArray(await anon.sale.countries())).toBe(true)
  })

  it('a wrong token → AuthError', async () => {
    const bad = new OnlineProxy({ apiKey: '0|wrong', baseUrl: BASE, fetch: insecureFetch })
    await expect(bad.client.balance()).rejects.toBeInstanceOf(AuthError)
  })
})
