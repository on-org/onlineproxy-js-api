# Changelog

## 2.0.0

A rewrite, ported from the structure of `onlinesim-js-api` 2.x. The public API changed completely; see the [docs](https://on-org.github.io/onlineproxy-js-api/).

### Removed

- `OnlineProxyDriver` (default export) and its methods `getProxy`, `getProxyList`, `rotateProxy`, `getAvailableProxiesForOrder`, `orderProxy`, `getProxyTariffs`, `getUserBalance`: replaced, see Changed.
- `createOrUpdateProxyComment` (`POST proxies/{id}/comment`): no such route in the API.
- `setBase`, `setToken`, `setLang`, `createRequest`, `getRequest`, `postRequest`, the `_base` class, the `dev_id` argument and the global `window.OnlineProxyDriver`.
- `RequestException`, `NoNumberException` and their OnlineSim error-code table (they never matched this API).
- The browser-like `User-Agent`; the `apikey`/`.php` request code copied from the OnlineSim SDK.
- The `axios` dependency; committed `dist/`, `index.html`, `.idea/`, jest/tslint/vite configs.

### Changed

- One client: `new OnlineProxy({ apiKey, baseUrl, lang, timeout, fetch })` with four sections: `client.client` (Client API), `client.sale`, `client.orders`, `client.account`. Named exports plus the client class as default export.
- `getUserBalance()` → `client.balance()` (`{ balance: '97.50' }`, money stays a string); `getProxyList()` → `client.proxies({ expired? })` (returns the array, not `{ proxies }`); `getProxy(id: string)` → `client.proxy(id: number)`; `getAvailableProxiesForOrder()` → `client.filters(filter?)` (lists normalized to arrays); `getProxyTariffs()` → `client.tariffs(filter?)` (`price` a string); `orderProxy(any)` → `client.order({ filters, period, price })` (typed, returns the `Proxy`); `rotateProxy(token)` → `client.rotate(tokenOrUrl)` (no bearer token, returns `true`).
- `baseUrl` is the API root (`https://onlineproxy.io/api/`); the client appends `client/v1/` or `v1/`.
- Types mirror the OpenAPI specs (nullable `login`/`password`/`geo_city`/`geo_operator`/`rotate_ip_url`, `rotate_ip_freq_options`, `city_rotation`, `rotate_city_freq`; no `comment`).
- Errors by HTTP status: `ApiError` (`status`, `message`, `errors`, `body`) with `AuthError` (401/403), `BannedError` (456), `NotFoundError` (404), `ValidationError` (422), `RateLimitError` (429, `retryAfter`); `TransportError` for network errors, timeouts and non-JSON bodies.
- Zero runtime dependencies (global `fetch`, Node.js ≥ 18), ESM + CommonJS + types built with tsup; license field matches LICENSE (Apache-2.0).

### Added

- Client API: `updateProxy`, `rotateCity`, `fingerprintProfiles`, `setFingerprint`.
- `client.sale`: `catalog`, `countries`, `pools`, `offer`, `orderMany`, `batchOrder`, `subscribe`, `deferredOrders`, `createDeferredOrder`.
- `client.orders`: `list`, `update`, `rotate`, `credentials`, `externalIp`, `vpnConfig`, `changeProtocol`, `recover`, `recovery`, `feedback`.
- `client.account`: `payment`, `checkBalance`, `periods`, `fee`.
- `Accept: application/json` and `User-Agent: onlineproxy-js-api/<version>` on every request, `lang` option, per-request timeout, injectable `fetch`.
- `MockOnlineProxy`: a built-in, in-process fake of the API for testing integrations offline (balance, offers, orders, cooldowns on an injected clock, `failNext`, request log). See the [testing guide](https://on-org.github.io/onlineproxy-js-api/testing).
- Docs site, CI on Node 22/24 plus a Node 18 smoke run, `publint`/`attw` package checks, npm trusted-publishing release workflow.
