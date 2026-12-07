---
title: onlineproxy-js-api
description: Typed, zero-dependency JavaScript/TypeScript client for the OnlineProxy API — buy mobile proxies, manage and rotate them.
---

## Install

Node.js 18 or newer (or any browser): the client uses the global `fetch` and has no runtime dependencies. Ships ESM, CommonJS and TypeScript types.

::code-group
```bash [npm]
npm install onlineproxy-js-api
```

```bash [pnpm]
pnpm add onlineproxy-js-api
```

```bash [yarn]
yarn add onlineproxy-js-api
```
::

## Quick start

Check the balance, pick a tariff, buy a proxy, rotate its IP.

```ts
import { OnlineProxy } from 'onlineproxy-js-api'

const client = new OnlineProxy({ apiKey: process.env.ONLINEPROXY_KEY })

const { balance } = await client.client.balance()
console.log(`balance: ${balance} USD`)

const filters = { geoCountry: ['DE'], type: ['private' as const] }
const [tariff] = await client.client.tariffs(filters)
if (!tariff) throw new Error('nothing on sale')

// The price must be the current tariff price; the balance is charged.
const proxy = await client.client.order({ filters, period: tariff.period, price: tariff.price })
console.log(`${proxy.protocol}://${proxy.login}:${proxy.password}@${proxy.host}:${proxy.port}`)

if (proxy.rotate_ip_url) await client.client.rotate(proxy.rotate_ip_url)
```

CommonJS: `const { OnlineProxy } = require('onlineproxy-js-api')`. The client class is also the default export.

## Client options

```ts
import { OnlineProxy } from 'onlineproxy-js-api'

const client = new OnlineProxy({
  apiKey: 'your-token',
  lang: 'en',
  timeout: 15_000,
})
```

| Option | Type | Default | Description |
|---|---|---|---|
| `apiKey` | `string` | — | API token (`<id>\|<secret>`), sent as `Authorization: Bearer <apiKey>`, never in the URL. Not needed for `client.rotate`, `sale.catalog`, `sale.countries`. |
| `baseUrl` | `string` | `https://onlineproxy.io/api/` | API root; the client appends `client/v1/…` or `v1/…`. Trailing slash optional. |
| `lang` | `string` | — | Language of server messages (`lang` query parameter), e.g. `en`, `ru`. Unset: the account language. |
| `timeout` | `number` | `30000` | Per-request timeout, ms. |
| `fetch` | `FetchLike` | global `fetch` | Transport: a proxy agent, a custom TLS setup, or a fake in tests. |

Every request sends `Accept: application/json` and `User-Agent: onlineproxy-js-api/<version>`.

Sections: [`client.client`](/client) (Client API: buy one proxy, manage, rotate), [`client.sale`](/sale) (catalog, pools, batch and deferred purchases), [`client.orders`](/orders) (bought orders), [`client.account`](/account) (balances, config). Offline testing: [MockOnlineProxy](/testing).

Returned objects keep the server's snake_case field names and its types: money is a decimal string (`"2.50"`) — never a float — except `account.payment()` amounts and `account.fee().percent`, which the server sends as numbers; dates are ISO-8601 strings. The `{ data: … }` wrapper of the `v1` API is removed, except for the paginated `orders.list()`. The lists of `client.filters()` are always arrays (the server may send objects with numeric keys).

Inputs are camelCase: filters are `{ geoCountry?, geoRegion?, geoCity?, geoOperator?, type?, protocol? }` (lists; empty = any), plus `cityRotation?` for purchases.

## Error handling

Every error extends `OnlineProxyError`. Branch on the class or `status`, never on `message`: it is localized.

| Class | When | Fields |
|---|---|---|
| `ApiError` | Any error answer: 400 business refusals, 500, and HTTP 200 `{"error": "…"}` (billing errors of `sale.orderMany`, `sale.batchOrder`, `account.checkBalance`). | `status`, `message`, `errors`, `body` |
| `AuthError` | 401 (missing or wrong token, API access disabled, IP not allowed) or 403 (another account's resource). Subclass of `ApiError`. | as `ApiError` |
| `BannedError` | 456: the account is banned. Subclass of `ApiError`. | as `ApiError` |
| `NotFoundError` | 404: unknown id. Subclass of `ApiError`. | as `ApiError` |
| `ValidationError` | 422; `errors` maps a field path (`filters.type`) to messages. Subclass of `ApiError`. | as `ApiError` |
| `RateLimitError` | 429: rate limit (60/min Client API, 120/min `v1`) or a per-proxy cooldown. Subclass of `ApiError`. | `retryAfter` (seconds, `null` without `Retry-After`) |
| `TransportError` | Network error, request timeout, or a body that is not JSON. | `status` (`null` without a response), `body` (first 500 chars) |

```ts
import { OnlineProxy, RateLimitError, ValidationError } from 'onlineproxy-js-api'

const client = new OnlineProxy({ apiKey: process.env.ONLINEPROXY_KEY })

try {
  await client.orders.rotate(3122)
} catch (error) {
  if (error instanceof RateLimitError) console.log(`retry in ${error.retryAfter ?? 60} s`)
  else if (error instanceof ValidationError) console.log(error.errors)
  else throw error
}
```
