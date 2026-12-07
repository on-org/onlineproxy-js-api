# onlineproxy-js-api

[![npm version](https://img.shields.io/npm/v/onlineproxy-js-api.svg)](https://www.npmjs.com/package/onlineproxy-js-api)
[![CI](https://github.com/on-org/onlineproxy-js-api/actions/workflows/ci.yml/badge.svg)](https://github.com/on-org/onlineproxy-js-api/actions/workflows/ci.yml)

Typed JavaScript/TypeScript client for the [OnlineProxy](https://onlineproxy.io) API: buy mobile proxies, manage and rotate them.
Zero runtime dependencies (global `fetch`), Node.js 18+ and browsers, ESM and CommonJS.

```bash
npm install onlineproxy-js-api
```

```ts
import { OnlineProxy } from 'onlineproxy-js-api'

const client = new OnlineProxy({ apiKey: process.env.ONLINEPROXY_KEY })

const { balance } = await client.client.balance()
const [tariff] = await client.client.tariffs({ geoCountry: ['DE'] })
if (tariff) {
  const proxy = await client.client.order({ filters: { geoCountry: ['DE'] }, period: tariff.period, price: tariff.price })
  console.log(`balance ${balance} USD, proxy ${proxy.host}:${proxy.port}`)
  if (proxy.rotate_ip_url) await client.client.rotate(proxy.rotate_ip_url)
}
```

## Testing

`MockOnlineProxy` is a built-in offline fake of the API: test your integration without network, token or money.
More in the [testing guide](https://on-org.github.io/onlineproxy-js-api/testing).

```ts
import assert from 'node:assert/strict'
import { MockOnlineProxy, RateLimitError } from 'onlineproxy-js-api'

const mock = new MockOnlineProxy({ balance: '10.00' })
const client = mock.client()

const proxy = await client.client.order({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.50' })
assert.equal(mock.balance(), '7.50')
const url = proxy.rotate_ip_url
assert.ok(url)
await client.client.rotate(url)
await assert.rejects(client.client.rotate(url), RateLimitError) // 120 s cooldown
mock.advanceClock(120)
assert.equal(await client.client.rotate(url), true)
```

Documentation: **https://on-org.github.io/onlineproxy-js-api/** · Changes: [CHANGELOG.md](CHANGELOG.md) · License: Apache-2.0
