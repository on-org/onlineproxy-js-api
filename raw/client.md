# Client API

> Balance, tariffs, buying one proxy, managing and rotating proxies — client.client.

The Client API (`https://onlineproxy.io/api/client/v1`) is the minimal integration: check prices, buy one proxy, manage it. A proxy here is the same object as an order in [`client.orders`](/orders): `proxy.id` works there too.

`ProxyFilter`: `{ geoCountry?, geoRegion?, geoCity?, geoOperator?, type?: ('private' | 'shared')[], protocol?: ('http' | 'socks5')[] }` — lists, empty or absent = any value.

`Proxy`: `{ id, login, password, protocol, host, port, geo_country, geo_city, geo_operator, private, rotate_ip_url, rotate_ip_freq, rotate_ip_freq_options, city_rotation, rotate_city_freq, start_at, stop_at }`. `login`/`password`/`geo_city`/`geo_operator` may be `null`; `rotate_ip_url` is `null` when the IP cannot be rotated on demand.

All methods can raise `AuthError` (401), `BannedError` (456), `RateLimitError` (429, 60 requests per minute) and `TransportError`.

## balance

Account balance in USD.

```ts
balance(): Promise<{ balance: string }>
```

`balance` is a decimal string with 2 decimals, negative when below zero.

```ts
const { balance } = await client.client.balance() // '97.50'
```

## filters

Filter values of the proxies available for purchase under the given filters.

```ts
filters(filter?: ProxyFilter): Promise<AvailableFilters>
```

`AvailableFilters`: `{ geo_country: (string | null)[], geo_region: (string | null)[], geo_city: { geo_city, geo_country }[], geo_operator: { geo_operator, geo_country }[], type, protocol }`. The server may send any list as an object with numeric keys (`{"0": "RU", "2": "BG"}`); the client always returns arrays, in order.

```ts
const { geo_city } = await client.client.filters({ geoCountry: ['DE'] })
```

Errors: `ValidationError` for malformed filters.

## tariffs

Purchase periods under the filters with their current minimum price.

```ts
tariffs(filter?: ProxyFilter): Promise<Array<{ period: number; price: string }>>
```

`[]` when nothing is available. Pass `period` and `price` unchanged to `order`.

```ts
const tariffs = await client.client.tariffs({ geoCountry: ['DE'], type: ['private'] })
```

## order

Buys one proxy and charges the balance. Not idempotent: each call buys a new proxy.

```ts
order(params: { filters?: OrderFilter; period: number; price: string }): Promise<Proxy>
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
        filters
      </code>
    </td>
    
    <td>
      <code>
        OrderFilter
      </code>
    </td>
    
    <td>
      <code>
        ProxyFilter
      </code>
      
       plus <code>
        cityRotation?: boolean
      </code>
      
       (<code>
        true
      </code>
      
       — only proxies with city rotation). Use the same filters as for <code>
        tariffs
      </code>
      
      .
    </td>
  </tr>
  
  <tr>
    <td>
      <code>
        period
      </code>
    </td>
    
    <td>
      <code>
        number
      </code>
    </td>
    
    <td>
      Days, a <code>
        period
      </code>
      
       of <code>
        tariffs()
      </code>
      
      .
    </td>
  </tr>
  
  <tr>
    <td>
      <code>
        price
      </code>
    </td>
    
    <td>
      <code>
        string
      </code>
    </td>
    
    <td>
      Must equal the current <code>
        price
      </code>
      
       of that period for the same filters (higher too is refused).
    </td>
  </tr>
</tbody>
</table>

```ts
const proxy = await client.client.order({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.50' })
```

Errors: `ApiError` 400 `No proxies available to order` (nothing matches, or the price is not the current one) or `Low Balance`; `ValidationError` (a missing period, a price that is not a string).

## proxies

Your proxies, without pagination, in no guaranteed order.

```ts
proxies(options?: { expired?: boolean }): Promise<Proxy[]>
```

Default: active proxies. `expired: true`: only finished ones (expired or refunded). Proxies of auto-renewal orders that have not started are in neither list.

```ts
const active = await client.client.proxies()
const finished = await client.client.proxies({ expired: true })
```

## proxy

One proxy, in any state.

```ts
proxy(id: number): Promise<Proxy>
```

```ts
const proxy = await client.client.proxy(id)
```

Errors: `NotFoundError`, `AuthError` 403 (another account's proxy).

## updateProxy

Changes the automatic IP and city rotation frequency. `0` disables it.

```ts
updateProxy(id: number, params?: { rotateIpFreq?: number; rotateCityFreq?: 0 | 2 | 8 | 12 | 24 }): Promise<Proxy>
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
      Minutes, 0–60. Non-zero needs <code>
        rotate_ip_url
      </code>
      
      .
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
      Hours. Non-zero needs <code>
        city_rotation
      </code>
      
      .
    </td>
  </tr>
</tbody>
</table>

```ts
const proxy = await client.client.updateProxy(id, { rotateIpFreq: 5 })
```

Errors: `ValidationError` (out of range, unsupported rotation), `ApiError` 400 `Proxy expired.`, `NotFoundError`.

## rotateCity

Queues a change of the proxy server within the same city. Once per 180 s per proxy.

```ts
rotateCity(id: number): Promise<true>
```

```ts
await client.client.rotateCity(id)
```

Errors: `RateLimitError` (cooldown; `retryAfter` holds the seconds left), `ApiError` 400 (no city rotation, or not active).

## fingerprintProfiles

TCP-fingerprint profiles a private proxy supports, and the current one.

```ts
fingerprintProfiles(id: number): Promise<{ profiles: string[]; current: string | null }>
```

```ts
const { profiles, current } = await client.client.fingerprintProfiles(id)
```

Errors: `ApiError` 400 `Provider doesn't support fingerprint.` (shared proxy or provider without fingerprints).

## setFingerprint

Sets the TCP-fingerprint profile, or resets it to the provider default with `null`.

```ts
setFingerprint(id: number, value: string | null): Promise<true>
```

```ts
await client.client.setFingerprint(id, 'Windows 7')
await client.client.setFingerprint(id, null)
```

Errors: `ValidationError` (`Invalid fingerprint value.`), `ApiError` 400 (not active, provider error).

## rotate

Queues an IP rotation of the proxy. Once per 120 s per proxy. Authorized by the proxy's rotation token, not by the API token: no `Authorization` header is sent.

```ts
rotate(tokenOrUrl: string): Promise<true>
```

Pass the whole `rotate_ip_url` or its `token` value. Anyone with that URL can rotate the IP: keep it secret.

```ts
const proxy = await client.client.proxy(id)
if (proxy.rotate_ip_url) await client.client.rotate(proxy.rotate_ip_url)
```

`true` means the rotation is queued, not done. Errors: `RateLimitError` (cooldown), `ApiError` 400 `Proxy expired or doesn't exist.`, `ValidationError` (a missing or malformed token).
