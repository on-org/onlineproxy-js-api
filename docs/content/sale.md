---
title: Sale
description: Catalog, pools, purchases, batch orders, stock subscriptions and deferred orders — client.sale.
navigation:
  order: 2
---

The sale part of the cabinet API (`https://onlineproxy.io/api/v1`). Prices are grouped into pools: one per period, country, type and price. Buy at a pool `price` exactly.

`OrderFilter`: `{ geoCountry?, geoRegion?, geoCity?, geoOperator?, type?, protocol?, cityRotation? }` — lists (empty = any) plus a boolean. The server echoes stored filters as `SaleFilters` (`{ geo_country: [], …, city_rotation: false }`, every key present).

All methods except `catalog` and `countries` need a token and can raise `AuthError`, `BannedError`, `RateLimitError` (120 requests per minute) and `TransportError`.

## catalog

Public price overview per country. No token needed.

```ts
catalog(): Promise<CatalogItem[]>
```

`CatalogItem`: `{ country, types: [{ type: 'shared', price }, { type: 'private', price }], periods: [{ period: 1 | 7 | 30, types }] }`. `price` is `null` when not in stock.

```ts
const catalog = await client.sale.catalog()
```

## countries

Country codes enabled for the catalog, sorted. No token needed. Not the list of countries in stock.

```ts
countries(): Promise<string[]>
```

```ts
const codes = await client.sale.countries() // ['AD', 'AE', …]
```

## pools

Sale pools with the stock at each price.

```ts
pools(filter?: ProxyFilter, options?: { period?: 1 | 7 | 14 | 30; cityRotation?: boolean }): Promise<Pool[]>
```

`Pool`: `{ filters: { geo_country, type }, count, price, period }`.

```ts
const pools = await client.sale.pools({ geoCountry: ['DE'] }, { period: 7 })
```

Errors: `ValidationError`.

## offer

What `count` purchases of a pool would get. Here `filters.type` is a single value.

```ts
offer(params: { filters: OfferFilter; period: 1 | 7 | 14 | 30; price: string; count: number }): Promise<Offer>
```

| Param | Type | Description |
|---|---|---|
| `filters` | `OfferFilter` | `OrderFilter` with a required single `type: 'private' \| 'shared'`. |
| `period` | `1 \| 7 \| 14 \| 30` | Days. |
| `price` | `string` | A pool price. |
| `count` | `number` | 1–10. |

`Offer`: `{ geo_city: string[], geo_operator: string[], rotate: { configurable, freq } | null, network: ('3g' | '4g' | '5g')[], vpn, fingerprint_supported }`.

```ts
const offer = await client.sale.offer({ filters: { type: 'shared', geoCountry: ['US'] }, period: 7, price: '5.00', count: 2 })
```

Errors: `ApiError` 400 `No proxies available to order` (no pool at this price or not enough stock), `ValidationError`.

## orderMany

Buys one proxy from a pool and debits the balance (bonus balance first, up to 30 % of the price). Synchronous: returns the created order.

```ts
orderMany(params: { filters?: OrderFilter; period: 1 | 7 | 14 | 30; price: string; proxyId?: number; referrerShopId?: string }): Promise<Order>
```

| Param | Type | Description |
|---|---|---|
| `filters` | `OrderFilter` | Pool filters. |
| `period`, `price` | | The pool's period and exact price. |
| `proxyId`, `referrerShopId` | `number`, `string` | Showcase purchase of a seller's proxy: both together. |

```ts
const order = await client.sale.orderMany({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.50' })
```

Errors: `ApiError` 400 `Insufficient funds.` / `No proxies available to order`, `ApiError` with `status` 200 for a billing error (`Payment not found!`), `ValidationError`.

## batchOrder

Queues the purchase of 2–10 proxies from one pool. A background job buys them; the created orders carry `batch_order_id`.

```ts
batchOrder(params: { filters?: OrderFilter; period: 1 | 7 | 14 | 30; price: string; count: number }): Promise<BatchOrder>
```

`BatchOrder`: `{ id, user_id, filters, period, price, count, status, created_at, updated_at }`; `status` is `new` in this answer.

```ts
const batch = await client.sale.batchOrder({ filters: { geoCountry: ['US'] }, period: 7, price: '5.00', count: 3 })
```

Errors: `ApiError` 400 `Insufficient funds.` / `No proxies available to order`, `ApiError` status 200 (billing), `ValidationError`.

## subscribe

E-mail notification once matching proxies are in stock.

```ts
subscribe(params: { filters?: OrderFilter; period?: 1 | 7 | 14 | 30; email: string }): Promise<Subscription>
```

An identical open subscription is returned unchanged. `Subscription`: `{ id, user_id, email, filters, period, check_at, satisfied_at, created_at, updated_at }`.

```ts
const sub = await client.sale.subscribe({ filters: { geoCountry: ['FR'] }, email: 'me@example.com' })
```

Errors: `ApiError` 400 `Proxy in stock` (buy instead), `RateLimitError` with `retryAfter: null` at 25 subscriptions, `ValidationError`.

## deferredOrders

Your deferred orders, not paginated.

```ts
deferredOrders(options?: { status?: DeferredOrderStatus; recent?: boolean }): Promise<DeferredOrder[]>
```

`recent: true` — only those updated within 30 minutes. `status`: `new`, `pending`, `success`, `missing`, `low_balance`, `failed`, `expired`.

```ts
const pending = await client.sale.deferredOrders({ status: 'pending' })
```

## createDeferredOrder

Saves a purchase to run after a balance top-up that references its id. No balance check, no debit now.

```ts
createDeferredOrder(params: { filters?: OrderFilter; period: 1 | 7 | 14 | 30; price: string; proxyId?: number; referrerShopId?: string }): Promise<DeferredOrder>
```

`DeferredOrder`: `{ id, user_id, payment_order_id, shop_user_id, proxy_id, filters, period, price, test_allow_real, status, order_id, created_at, updated_at }`.

```ts
const deferred = await client.sale.createDeferredOrder({ filters: { geoCountry: ['DE'] }, period: 30, price: '40.00' })
```

Errors: `ApiError` 400 `No proxies available to order` (no pool at this price), `ValidationError`.
