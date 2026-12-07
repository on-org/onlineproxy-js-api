/** `client.sale` through a fake transport with the captures as answers. */
import { describe, expect, it } from 'vitest'
import { fakeClient, fixture, path, query } from './helpers'

const ORDER = fixture<{ data: Record<string, unknown> }>('put_api_v1_orders_order_flow_200').data
const SALE_FILTERS = { geo_country: ['DE'], geo_region: [], geo_city: [], geo_operator: [], type: ['private'], protocol: [], city_rotation: false }

describe('sale', () => {
  it('catalog: GET v1/sale/catalog without a bearer token; no data wrapper', async () => {
    const body = fixture<unknown[]>('get_api_v1_sale_catalog_anon_200')
    const { client, last } = fakeClient([{ json: body }])
    const catalog = await client.sale.catalog()
    expect(catalog).toEqual(body)
    expect(catalog[0]!.periods.map((p) => p.period)).toEqual([1, 7, 30])
    expect(path(last())).toBe('v1/sale/catalog')
    expect(last().headers.Authorization).toBeUndefined()
  })

  it('countries: GET v1/sale/countries without a token, unwrapped', async () => {
    const { client, last } = fakeClient([{ json: fixture('get_api_v1_sale_countries_anon_200') }])
    await expect(client.sale.countries()).resolves.toEqual(['AD', 'AE', 'AF'])
    expect(path(last())).toBe('v1/sale/countries')
    expect(last().headers.Authorization).toBeUndefined()
  })

  it('pools: GET v1/sale/pools with filters, period and city_rotation', async () => {
    const { client, last } = fakeClient([{ json: fixture('get_api_v1_sale_pools_200') }])
    const pools = await client.sale.pools({ type: ['shared', 'private'] }, { period: 1, cityRotation: true })
    expect(pools[2]).toEqual({ filters: { geo_country: 'US', type: 'private' }, count: 2, price: '4.00', period: 1 })
    expect(last().headers.Authorization).toBe('Bearer test-key')
    expect(query(last())).toEqual([
      ['type[]', 'shared'],
      ['type[]', 'private'],
      ['period', '1'],
      ['city_rotation', '1'],
    ])
  })

  it('offer: GET v1/sale/offer, filters nested, type single', async () => {
    const { client, last } = fakeClient([{ json: fixture('get_api_v1_sale_offer_200') }])
    const offer = await client.sale.offer({ filters: { type: 'shared', geoCity: ['Kyiv'] }, period: 7, price: '3.25', count: 1 })
    expect(offer).toMatchObject({ geo_city: ['Kyiv'], rotate: { configurable: false, freq: [3] }, vpn: false })
    expect(path(last())).toBe('v1/sale/offer')
    expect(query(last())).toEqual([
      ['filters[geo_city][]', 'Kyiv'],
      ['filters[type]', 'shared'],
      ['period', '7'],
      ['price', '3.25'],
      ['count', '1'],
    ])
  })

  it('orderMany: POST v1/sale/order, unwrapped Order (201)', async () => {
    const { client, calls } = fakeClient([
      { status: 201, json: { data: ORDER } },
      { status: 201, json: { data: ORDER } },
    ])
    await expect(client.sale.orderMany({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.50' })).resolves.toEqual(ORDER)
    expect(calls[0]!.method).toBe('POST')
    expect(path(calls[0]!)).toBe('v1/sale/order')
    expect(calls[0]!.body).toEqual({ filters: { geo_country: ['DE'] }, period: 1, price: '2.50' })
    await client.sale.orderMany({ period: 7, price: '1.00', proxyId: 9, referrerShopId: 'shop1', filters: { type: ['private'] } })
    expect(calls[1]!.body).toEqual({ filters: { type: ['private'] }, period: 7, price: '1.00', proxy_id: 9, referrer_shop_id: 'shop1' })
  })

  it('batchOrder: POST v1/sale/batchOrder', async () => {
    const batch = { id: 4, user_id: 1, filters: SALE_FILTERS, period: 7, price: '12.00', count: 3, status: 'new', created_at: 'x', updated_at: 'x' }
    const { client, last } = fakeClient([{ status: 201, json: { data: batch } }])
    await expect(client.sale.batchOrder({ filters: { geoCountry: ['DE'] }, period: 7, price: '12.00', count: 3 })).resolves.toEqual(batch)
    expect(path(last())).toBe('v1/sale/batchOrder')
    expect(last().body).toEqual({ filters: { geo_country: ['DE'] }, period: 7, price: '12.00', count: 3 })
  })

  it('subscribe: POST v1/sale/order/subscriptions', async () => {
    const sub = { id: 2, user_id: 1, email: 'me@example.com', filters: SALE_FILTERS, period: null, check_at: null, satisfied_at: null, created_at: 'x', updated_at: 'x' }
    const { client, last } = fakeClient([{ status: 201, json: { data: sub } }])
    await expect(client.sale.subscribe({ filters: { geoCountry: ['DE'] }, email: 'me@example.com' })).resolves.toEqual(sub)
    expect(path(last())).toBe('v1/sale/order/subscriptions')
    expect(last().body).toEqual({ filters: { geo_country: ['DE'] }, email: 'me@example.com' })
  })

  it('deferredOrders: GET v1/deferred-orders with status and recent=1', async () => {
    const { client, calls } = fakeClient([{ json: fixture('get_api_v1_deferred-orders_200') }, { json: { data: [] } }])
    await expect(client.sale.deferredOrders()).resolves.toEqual([])
    await client.sale.deferredOrders({ status: 'pending', recent: true })
    expect(path(calls[0]!)).toBe('v1/deferred-orders')
    expect(calls.map(query)).toEqual([
      [],
      [
        ['status', 'pending'],
        ['recent', '1'],
      ],
    ])
  })

  it('createDeferredOrder: POST v1/deferred-orders', async () => {
    const deferred = { id: 3, status: 'new', price: '2.50' }
    const { client, last } = fakeClient([{ status: 201, json: { data: deferred } }])
    await expect(client.sale.createDeferredOrder({ period: 1, price: '2.50' })).resolves.toEqual(deferred)
    expect(last().method).toBe('POST')
    expect(path(last())).toBe('v1/deferred-orders')
    expect(last().body).toEqual({ period: 1, price: '2.50' })
  })
})
