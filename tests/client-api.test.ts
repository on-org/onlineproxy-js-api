/** `client.client` (Client API) through a fake transport with the captures as answers. */
import { describe, expect, it } from 'vitest'
import { fakeClient, fixture, path, query } from './helpers'

const PROXY = fixture<Record<string, unknown>>('get_api_client_v1_proxies_order_flow_200')

describe('client', () => {
  it('balance: GET client/v1/balance, money stays a string', async () => {
    const { client, last } = fakeClient([{ json: fixture('get_api_client_v1_balance_200') }])
    await expect(client.client.balance()).resolves.toEqual({ balance: '97.50' })
    expect(last().method).toBe('GET')
    expect(path(last())).toBe('client/v1/balance')
  })

  it('filters: lists sent as objects with numeric keys become arrays, in order', async () => {
    const { client, last } = fakeClient([{ json: fixture('get_api_client_v1_filters_200') }])
    const filters = await client.client.filters({ geoCountry: ['US', 'DE'], type: ['private'] })
    expect(path(last())).toBe('client/v1/filters')
    expect(query(last())).toEqual([
      ['geo_country[]', 'US'],
      ['geo_country[]', 'DE'],
      ['type[]', 'private'],
    ])
    expect(filters).toEqual({
      geo_country: ['US', 'DE', 'GB'],
      geo_region: ['New York', 'Land Berlin', 'England'],
      geo_city: [
        { geo_city: 'New York', geo_country: 'US' },
        { geo_city: 'Berlin', geo_country: 'DE' },
        { geo_city: 'London', geo_country: 'GB' },
      ],
      geo_operator: [
        { geo_operator: 'Verizon', geo_country: 'US' },
        { geo_operator: 'Telekom', geo_country: 'DE' },
        { geo_operator: 'EE', geo_country: 'GB' },
      ],
      type: ['private', 'shared'],
      protocol: ['http', 'socks5'],
    })
  })

  it('filters: plain arrays and null items stay as they are', async () => {
    const json = { geo_country: ['RU', null], geo_region: [], geo_city: [], geo_operator: [], type: ['shared'], protocol: ['http'] }
    const { client, last } = fakeClient([{ json }])
    await expect(client.client.filters()).resolves.toEqual(json)
    expect(query(last())).toEqual([])
  })

  it('tariffs: GET client/v1/tariffs with filters', async () => {
    const { client, last } = fakeClient([{ json: fixture('get_api_client_v1_tariffs_200') }])
    const tariffs = await client.client.tariffs({ geoCountry: ['UA'], protocol: ['http', 'socks5'] })
    expect(tariffs[1]).toEqual({ period: 7, price: '3.25' })
    expect(query(last())).toEqual([
      ['geo_country[]', 'UA'],
      ['protocol[]', 'http'],
      ['protocol[]', 'socks5'],
    ])
  })

  it('order: POST client/v1/order with a JSON body; empty filters omitted', async () => {
    const { client, calls } = fakeClient([
      { status: 201, json: PROXY },
      { status: 201, json: PROXY },
    ])
    const proxy = await client.client.order({
      filters: { geoCountry: ['DE'], geoCity: [], type: ['private'], cityRotation: false },
      period: 1,
      price: '2.50',
    })
    expect(proxy).toEqual(PROXY)
    expect(calls[0]!.method).toBe('POST')
    expect(path(calls[0]!)).toBe('client/v1/order')
    expect(calls[0]!.headers['Content-Type']).toBe('application/json')
    expect(calls[0]!.body).toEqual({ filters: { geo_country: ['DE'], type: ['private'], city_rotation: false }, period: 1, price: '2.50' })
    await client.client.order({ period: 7, price: '12.00' })
    expect(calls[1]!.body).toEqual({ period: 7, price: '12.00' })
  })

  it('proxies: GET client/v1/proxies, expired as 1/0, omitted when unset', async () => {
    const { client, calls } = fakeClient([
      { json: fixture('get_api_client_v1_proxies_flow_200') },
      { json: fixture('get_api_client_v1_proxies_200') },
      { json: [] },
    ])
    const list = await client.client.proxies()
    expect(list[0]).toMatchObject({ id: 3122, rotate_ip_freq_options: null, private: true })
    await expect(client.client.proxies({ expired: true })).resolves.toEqual([])
    await client.client.proxies({ expired: false })
    expect(calls.map(query)).toEqual([[], [['expired', '1']], [['expired', '0']]])
  })

  it('proxy: GET client/v1/proxies/{id}; 404 → NotFoundError', async () => {
    const { client, calls } = fakeClient([{ json: PROXY }, { status: 404, json: fixture('get_api_client_v1_proxies_order_404') }])
    await expect(client.client.proxy(3122)).resolves.toEqual(PROXY)
    expect(path(calls[0]!)).toBe('client/v1/proxies/3122')
    await expect(client.client.proxy(1)).rejects.toMatchObject({ name: 'NotFoundError', message: 'Order not found.' })
  })

  it('updateProxy: PUT client/v1/proxies/{id}; 422 carries errors', async () => {
    const { client, calls } = fakeClient([
      { json: fixture('put_api_client_v1_proxies_order_flow_200') },
      { status: 422, json: fixture('put_api_client_v1_proxies_order_flow_422') },
    ])
    await expect(client.client.updateProxy(3122, { rotateIpFreq: 0, rotateCityFreq: 2 })).resolves.toMatchObject({ id: 3122 })
    expect(calls[0]!.method).toBe('PUT')
    expect(calls[0]!.body).toEqual({ rotate_ip_freq: 0, rotate_city_freq: 2 })
    await expect(client.client.updateProxy(3122, { rotateIpFreq: 61 })).rejects.toMatchObject({
      name: 'ValidationError',
      errors: { rotate_ip_freq: ['The rotate ip freq must not be greater than 60.'] },
    })
    expect(calls[1]!.body).toEqual({ rotate_ip_freq: 61 })
  })

  it('rotateCity: POST client/v1/proxies/{id}/rotate-city → true', async () => {
    const { client, last } = fakeClient([{ status: 202, json: { message: 'Proxy server within the city will be changed soon.' } }])
    await expect(client.client.rotateCity(3122)).resolves.toBe(true)
    expect(last().method).toBe('POST')
    expect(path(last())).toBe('client/v1/proxies/3122/rotate-city')
    expect(last().body).toBeUndefined()
  })

  it('fingerprintProfiles: GET …/fingerprint-profiles; a shared proxy is 400', async () => {
    const { client, calls } = fakeClient([
      { json: { profiles: ['Windows 7', 'Linux'], current: null } },
      { status: 400, json: fixture('get_api_client_v1_proxies_order_fingerprint-profiles_flow_400') },
    ])
    await expect(client.client.fingerprintProfiles(5)).resolves.toEqual({ profiles: ['Windows 7', 'Linux'], current: null })
    expect(path(calls[0]!)).toBe('client/v1/proxies/5/fingerprint-profiles')
    await expect(client.client.fingerprintProfiles(5)).rejects.toMatchObject({ status: 400, message: "Provider doesn't support fingerprint." })
  })

  it('setFingerprint: PUT …/fingerprint with the value or null', async () => {
    const { client, calls } = fakeClient([{ status: 204 }, { status: 204 }])
    await expect(client.client.setFingerprint(5, 'Linux')).resolves.toBe(true)
    await expect(client.client.setFingerprint(5, null)).resolves.toBe(true)
    expect(calls.map((c) => [c.method, path(c), c.body])).toEqual([
      ['PUT', 'client/v1/proxies/5/fingerprint', { fingerprint: 'Linux' }],
      ['PUT', 'client/v1/proxies/5/fingerprint', { fingerprint: null }],
    ])
  })

  it('rotate: GET client/v1/rotate?token= without a bearer token; accepts rotate_ip_url', async () => {
    const token = 'x'.repeat(64)
    const { client, calls } = fakeClient([
      { status: 202, json: fixture('get_api_client_v1_rotate_flow_202') },
      { status: 202, json: fixture('get_api_client_v1_rotate_flow_202') },
      { status: 422, json: fixture('get_api_client_v1_rotate_anon_422') },
    ])
    await expect(client.client.rotate(token)).resolves.toBe(true)
    await expect(client.client.rotate(PROXY.rotate_ip_url as string)).resolves.toBe(true)
    for (const call of calls) {
      expect(call.method).toBe('GET')
      expect(path(call)).toBe('client/v1/rotate')
      expect(query(call)).toEqual([['token', token]])
      expect(call.headers.Authorization).toBeUndefined()
    }
    await expect(client.client.rotate('')).rejects.toMatchObject({ name: 'ValidationError', status: 422 })
    expect(query(calls[2]!)).toEqual([])
  })
})
