# Orders

> Bought orders — list, settings, rotation, credentials, VPN config, protocol change, recovery, feedback — client.orders.

An order is a bought proxy; its `id` is the proxy `id` of the [Client API](/client).

`Order`: `{ id, proxy_id, user_id, login, password, protocol, host, port, ip_version, private, geo_country, geo_region, geo_city, geo_operator, rotate_ip_token, rotate_ip_freq, ip_rotated_at, city_rotation, rotate_city_freq, city_rotated_at, credentials_changed_at, credentials_change_seen_at, fingerprint, price, fee, income, bonus, prolong_period, prolong_status, prolong_order_id, period, batch_order_id, stop_at, created_at, updated_at }`. Money fields are decimal strings.

All methods can raise `AuthError` (401, or 403 for another account's order), `NotFoundError`, `BannedError`, `RateLimitError` and `TransportError`.

## list

Your orders, newest first, 15 per page.

```ts
list(options?: { from?: string; to?: string; page?: number }): Promise<Page<BuyerOrder>>
```

<table>
<thead>
  <tr>
    <th>
      Param
    </th>
    
    <th>
      Type
    </th>
    
    <th>
      Description
    </th>
  </tr>
</thead>

<tbody>
  <tr>
    <td>
      <code>
        from
      </code>
      
      , <code>
        to
      </code>
    </td>
    
    <td>
      <code>
        string
      </code>
    </td>
    
    <td>
      Creation time bounds, inclusive. Prefer ISO-8601 with an offset: a value without one is read as UTC+3.
    </td>
  </tr>
  
  <tr>
    <td>
      <code>
        page
      </code>
    </td>
    
    <td>
      <code>
        number
      </code>
    </td>
    
    <td>
      From 1.
    </td>
  </tr>
</tbody>
</table>

`Page<T>`: `{ data: T[], links: { first, last, prev, next }, meta: { current_page, from, last_page, links, path, per_page, to, total } }`. `BuyerOrder` is `Order` plus `proxy`, `cashback`, `debit_bonus_transaction`, `credit_bonus_transaction`.

```ts
const page = await client.orders.list({ page: 1 })
console.log(`${page.meta.total} orders`)
```

## update

Changes rotation intervals and auto-renewal; omitted fields keep their values.

```ts
update(id: number, params?: { rotateIpFreq?: number; rotateCityFreq?: 0 | 2 | 8 | 12 | 24; prolongPeriod?: number | null }): Promise<Order>
```

<table>
<thead>
  <tr>
    <th>
      Param
    </th>
    
    <th>
      Type
    </th>
    
    <th>
      Description
    </th>
  </tr>
</thead>

<tbody>
  <tr>
    <td>
      <code>
        rotateIpFreq
      </code>
    </td>
    
    <td>
      <code>
        number
      </code>
    </td>
    
    <td>
      Minutes, 0–60; <code>
        0
      </code>
      
       — off.
    </td>
  </tr>
  
  <tr>
    <td>
      <code>
        rotateCityFreq
      </code>
    </td>
    
    <td>
      <code>
        0 | 2 | 8 | 12 | 24
      </code>
    </td>
    
    <td>
      Hours; <code>
        0
      </code>
      
       — off.
    </td>
  </tr>
  
  <tr>
    <td>
      <code>
        prolongPeriod
      </code>
    </td>
    
    <td>
      <code>
        number | null
      </code>
    </td>
    
    <td>
      Auto-renewal period, days; <code>
        null
      </code>
      
       turns it off.
    </td>
  </tr>
</tbody>
</table>

```ts
const order = await client.orders.update(id, { prolongPeriod: 30 })
```

Errors: `ValidationError` (`The selected renewal period is not available.`, `Renewal is not available.`), `ApiError` 400 `Proxy expired.`.

## rotate

Queues an IP rotation. Once per 60 s per order.

```ts
rotate(id: number): Promise<{ rotate_ip_available_in: number }>
```

```ts
const { rotate_ip_available_in } = await client.orders.rotate(id)
```

Errors: `RateLimitError` (cooldown), `ApiError` 400 (no IP rotation, or not active).

## credentials

Current connection settings of an active order. 10 requests per minute per user.

```ts
credentials(id: number): Promise<{ protocol: 'http' | 'socks5'; host: string; port: number; login: string; password: string }>
```

```ts
const { host, port, login, password } = await client.orders.credentials(id)
```

Errors: `ApiError` 400 `Order is not on sale`.

## externalIp

The IP address seen through the proxy. Can take about 10 s.

```ts
externalIp(id: number): Promise<{ ip: string }>
```

```ts
const { ip } = await client.orders.externalIp(id)
```

Errors: `ApiError` 400 (not active, IP not determined).

## vpnConfig

Downloads the OpenVPN configuration of an active order whose provider supports it.

```ts
vpnConfig(id: number): Promise<{ contentType: string; filename: string | null; bytes: Uint8Array }>
```

`contentType` is `text/plain` (a `config.ovpn`) or `application/zip`, depending on the provider.

```ts
import { writeFile } from 'node:fs/promises'

const file = await client.orders.vpnConfig(id)
await writeFile(file.filename ?? 'config.ovpn', file.bytes)
```

Errors: `ApiError` 400 (not active, no VPN), `ApiError` 500 (invalid provider answer).

## changeProtocol

Switches the proxy to another protocol, at most twice per order. Credentials or even the proxy may change: apply the `to` values.

```ts
changeProtocol(id: number, protocol: 'http' | 'socks5'): Promise<ProtocolChange>
```

`ProtocolChange`: `{ id, order_id, changes: { protocol?, login?, password?, host?, port?, proxy_id? }, created_at, updated_at }`, each change `{ from, to }`.

```ts
const { changes } = await client.orders.changeProtocol(id, 'socks5')
```

Errors: `ApiError` 400 `Protocol change is not available.`, `RateLimitError` (a change in progress, `retryAfter: null`), `ValidationError`.

## recover

Queues a recovery of a non-working private proxy: health check, reboot, check again and, with `replaceAllowed`, a replacement.

```ts
recover(id: number, params: { replaceAllowed: boolean }): Promise<ProxyRecovery>
```

`ProxyRecovery`: `{ id, order_id, replace_allowed, state, precheck, reboot, postcheck, replace, replace_changes, status, ticket_id, available_in, created_at, updated_at }`. `status` is `null` while in progress.

```ts
const recovery = await client.orders.recover(id, { replaceAllowed: false })
```

Errors: `ApiError` 400 `Recovery is not supported.` / `Order is not on sale`, `RateLimitError` (the previous recovery is not finished, or the reboot interval).

## recovery

A recovery; poll it until `status` is not `null`.

```ts
recovery(recoveryId: number): Promise<ProxyRecovery>
```

```ts
const { status } = await client.orders.recovery(7)
```

Errors: `NotFoundError` `ProxyRecovery not found.`.

## feedback

Creates the order feedback, or updates it; omitted fields keep their values.

```ts
feedback(id: number, params: { rating?: boolean; review?: string }): Promise<Feedback>
```

`Feedback`: `{ id, order_id, rating, review, created_at, updated_at }`. `review` is 4–255 characters.

```ts
await client.orders.feedback(id, { rating: true, review: 'Stable and fast' })
```

Errors: `ValidationError`.
