/** `client.orders` through a fake transport with the captures as answers. */
import { describe, expect, it } from 'vitest'
import { fakeClient, fixture, path, query } from './helpers'

const RECOVERY = {
  id: 7,
  order_id: 3122,
  replace_allowed: false,
  state: 'new',
  precheck: null,
  reboot: null,
  postcheck: null,
  replace: null,
  replace_changes: null,
  status: null,
  ticket_id: null,
  available_in: 0,
  created_at: '2026-12-07T11:59:44.000000Z',
  updated_at: '2026-12-07T11:59:44.000000Z',
}

describe('orders', () => {
  it('list: GET v1/orders/buyer; the paginator is returned whole', async () => {
    const body = fixture<{ data: unknown[]; meta: { total: number } }>('get_api_v1_orders_buyer_200')
    const { client, calls } = fakeClient([{ json: body }, { json: body }])
    const page = await client.orders.list()
    expect(page).toEqual(body)
    expect(page.data[0]).toMatchObject({ id: 3122, proxy: { id: 17836, hostname: null }, cashback: null })
    expect(page.links.next).toBeNull()
    expect(path(calls[0]!)).toBe('v1/orders/buyer')
    await client.orders.list({ from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z', page: 2 })
    expect(calls.map(query)).toEqual([
      [],
      [
        ['from', '2026-12-01T00:00:00Z'],
        ['to', '2026-12-31T00:00:00Z'],
        ['page', '2'],
      ],
    ])
  })

  it('update: PUT v1/orders/{id}; prolongPeriod null is sent (turns renewal off)', async () => {
    const body = fixture<{ data: unknown }>('put_api_v1_orders_order_flow_200')
    const { client, calls } = fakeClient([{ json: body }, { json: body }])
    await expect(client.orders.update(3122, { rotateIpFreq: 5, rotateCityFreq: 0, prolongPeriod: 7 })).resolves.toEqual(body.data)
    expect(calls[0]!.method).toBe('PUT')
    expect(path(calls[0]!)).toBe('v1/orders/3122')
    expect(calls[0]!.body).toEqual({ rotate_ip_freq: 5, rotate_city_freq: 0, prolong_period: 7 })
    await client.orders.update(3122, { prolongPeriod: null })
    expect(calls[1]!.body).toEqual({ prolong_period: null })
  })

  it('rotate: POST v1/orders/{id}/rotate → rotate_ip_available_in', async () => {
    const { client, last } = fakeClient([{ status: 202, json: fixture('post_api_v1_orders_order_rotate_flow_202') }])
    await expect(client.orders.rotate(3122)).resolves.toEqual({ rotate_ip_available_in: 60 })
    expect(last().method).toBe('POST')
    expect(path(last())).toBe('v1/orders/3122/rotate')
  })

  it('credentials: GET v1/orders/{id}/credentials, unwrapped; 404 → NotFoundError', async () => {
    const { client, calls } = fakeClient([
      { json: fixture('get_api_v1_orders_order_credentials_flow_200') },
      { status: 404, json: fixture('get_api_v1_orders_order_credentials_404') },
    ])
    await expect(client.orders.credentials(3122)).resolves.toEqual({
      protocol: 'socks5',
      host: '192.0.2.10',
      port: 28630,
      login: 'user123',
      password: 'pass123',
    })
    expect(path(calls[0]!)).toBe('v1/orders/3122/credentials')
    await expect(client.orders.credentials(1)).rejects.toMatchObject({ name: 'NotFoundError' })
  })

  it('externalIp: GET v1/orders/{id}/external-ip', async () => {
    const { client, last } = fakeClient([{ json: { ip: '203.0.113.10' } }])
    await expect(client.orders.externalIp(3122)).resolves.toEqual({ ip: '203.0.113.10' })
    expect(path(last())).toBe('v1/orders/3122/external-ip')
  })

  it('vpnConfig: GET v1/orders/{id}/vpn-config → content type, file name and bytes', async () => {
    const { client, last } = fakeClient([
      {
        raw: 'client\ndev tun\n',
        headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Content-Disposition': 'attachment; filename="config.ovpn"' },
      },
    ])
    const file = await client.orders.vpnConfig(3122)
    expect(path(last())).toBe('v1/orders/3122/vpn-config')
    expect(last().headers.Accept).toBe('application/json')
    expect(file.contentType).toBe('text/plain')
    expect(file.filename).toBe('config.ovpn')
    expect(new TextDecoder().decode(file.bytes)).toBe('client\ndev tun\n')
  })

  it('vpnConfig: a zip is returned byte for byte; a JSON error maps as usual', async () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00])
    const fetch = async (input: string) =>
      input.endsWith('/1/vpn-config')
        ? new Response(zip, { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="ovpn-config.zip"' } })
        : new Response(JSON.stringify(fixture('get_api_v1_orders_order_vpn-config_404')), { status: 404 })
    const { OnlineProxy } = await import('../src')
    const client = new OnlineProxy({ apiKey: 'k', fetch })
    await expect(client.orders.vpnConfig(1)).resolves.toEqual({ contentType: 'application/zip', filename: 'ovpn-config.zip', bytes: zip })
    await expect(client.orders.vpnConfig(2)).rejects.toMatchObject({ name: 'NotFoundError', message: 'Order not found.' })
  })

  it('changeProtocol: POST v1/orders/{id}/protocol-change', async () => {
    const change = { id: 1, order_id: 3122, changes: { protocol: { from: 'socks5', to: 'http' } }, created_at: 'x', updated_at: 'x' }
    const { client, last } = fakeClient([{ status: 201, json: { data: change } }])
    await expect(client.orders.changeProtocol(3122, 'http')).resolves.toEqual(change)
    expect(path(last())).toBe('v1/orders/3122/protocol-change')
    expect(last().body).toEqual({ protocol: 'http' })
  })

  it('recover: POST v1/orders/{id}/recover', async () => {
    const { client, last } = fakeClient([{ status: 201, json: { data: RECOVERY } }])
    await expect(client.orders.recover(3122, { replaceAllowed: false })).resolves.toEqual(RECOVERY)
    expect(path(last())).toBe('v1/orders/3122/recover')
    expect(last().body).toEqual({ replace_allowed: false })
  })

  it('recovery: GET v1/proxy-recoveries/{id}', async () => {
    const { client, last } = fakeClient([{ json: { data: RECOVERY } }])
    await expect(client.orders.recovery(7)).resolves.toEqual(RECOVERY)
    expect(last().method).toBe('GET')
    expect(path(last())).toBe('v1/proxy-recoveries/7')
  })

  it('feedback: POST v1/orders/{id}/feedback; 422 from the capture', async () => {
    const fb = { id: 1, order_id: 3122, rating: true, review: 'Works fine', created_at: 'x', updated_at: 'x' }
    const { client, calls } = fakeClient([
      { status: 201, json: { data: fb } },
      { status: 422, json: fixture('post_api_v1_orders_order_feedback_flow_422') },
    ])
    await expect(client.orders.feedback(3122, { rating: true, review: 'Works fine' })).resolves.toEqual(fb)
    expect(path(calls[0]!)).toBe('v1/orders/3122/feedback')
    expect(calls[0]!.body).toEqual({ rating: true, review: 'Works fine' })
    await expect(client.orders.feedback(3122, {})).rejects.toMatchObject({
      name: 'ValidationError',
      errors: { rating: ['The rating field must be true or false.'] },
    })
    expect(calls[1]!.body).toEqual({})
  })
})
