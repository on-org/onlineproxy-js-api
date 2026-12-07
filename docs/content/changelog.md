---
title: Changelog
description: Release notes of onlineproxy-js-api.
navigation:
  order: 6
---

The full history is in [CHANGELOG.md](https://github.com/on-org/onlineproxy-js-api/blob/main/CHANGELOG.md).

## 2.0.0

A rewrite with a new API; v1 code does not run unchanged.

- One client, `new OnlineProxy({ apiKey })`, with four sections: `client.client` (Client API), `client.sale`, `client.orders`, `client.account` — the whole buyer API instead of eight Client API calls.
- v1 → v2: `getUserBalance` → `client.balance`, `getProxyList` → `client.proxies`, `getProxy` → `client.proxy`, `getAvailableProxiesForOrder` → `client.filters`, `getProxyTariffs` → `client.tariffs`, `orderProxy` → `client.order`, `rotateProxy` → `client.rotate`. `createOrUpdateProxyComment` is gone (no such route).
- Money stays a decimal string; types follow the OpenAPI specs.
- Typed errors by HTTP status: `ApiError`, `AuthError`, `BannedError`, `NotFoundError`, `ValidationError`, `RateLimitError` (`retryAfter`), `TransportError`.
- Zero runtime dependencies (global `fetch`, Node.js 18+), ESM + CommonJS + types.
- New: `MockOnlineProxy`, an offline fake of the API for your tests — see [Testing](/testing).
