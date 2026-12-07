/**
 * Wire types. They mirror the schemas of the OnlineProxy OpenAPI specs (`client-v1.yml`, `public-v1.yml`):
 * snake_case field names as sent by the server, nullability and enums as specified. Money stays a decimal string
 * (`"2.50"`), dates stay ISO-8601 strings. One client-side normalisation: the lists of `client.filters()`, which the
 * server may send as objects with numeric keys, become arrays. `{ data: … }` wrappers of `api/v1` are removed,
 * except for the paginated `orders.list()`.
 */

/** Minimal `fetch` signature the client needs; the global `fetch` and test fakes both match it. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export interface ClientOptions {
  /** API token (`<id>|<secret>`), sent as `Authorization: Bearer <apiKey>`. Not needed for `rotate`, `sale.catalog`, `sale.countries`. */
  apiKey?: string
  /** API root. Default `https://onlineproxy.io/api/`; the client appends `client/v1/…` or `v1/…`. Trailing slash optional. */
  baseUrl?: string
  /** Language of server messages (`lang` query parameter), e.g. `en`, `ru`. Sent only when set. */
  lang?: string
  /** Per-request timeout in milliseconds. Default `30000`. */
  timeout?: number
  /** Transport. Default: the global `fetch`. */
  fetch?: FetchLike
}

// ----- shared -----

/** Decimal string with 2 fraction digits, USD, e.g. `"2.50"`. */
export type Money = string
export type ProxyType = 'private' | 'shared'
export type Protocol = 'http' | 'socks5'
/** Rental period in days. */
export type Period = 1 | 7 | 14 | 30
/** City rotation frequency, hours; `0` — off. */
export type CityRotationFreq = 0 | 2 | 8 | 12 | 24

/** Proxy filters. Every list: absent or empty = any value. */
export interface ProxyFilter {
  /** Countries, uppercase ISO 3166-1 alpha-2 (`geo_country`). */
  geoCountry?: string[]
  /** Region names (`geo_region`). */
  geoRegion?: string[]
  /** City names (`geo_city`). */
  geoCity?: string[]
  /** Mobile operator names (`geo_operator`). */
  geoOperator?: string[]
  type?: ProxyType[]
  protocol?: Protocol[]
}

/** Filters of a purchase: `ProxyFilter` plus `cityRotation` (`true` — only proxies with city rotation). */
export interface OrderFilter extends ProxyFilter {
  cityRotation?: boolean
}

/** Filters of `sale.offer`: `type` is a single required value there. */
export interface OfferFilter extends Omit<OrderFilter, 'type'> {
  type: ProxyType
}

export interface FilterCity {
  geo_city: string
  geo_country: string
}

export interface FilterOperator {
  geo_operator: string
  geo_country: string
}

/** Error body of a non-2xx answer. */
export interface ErrorBody {
  message: string
  errors?: Record<string, string[]>
}

// ----- client (Client API) -----

export interface Balance {
  /** Balance in USD; negative when below zero. */
  balance: Money
}

/** `client.filters()`: lists normalized to arrays (the server may send objects with numeric keys). */
export interface AvailableFilters {
  /** May contain `null` (a device without a country). */
  geo_country: Array<string | null>
  /** May contain `null` (a device without a region). */
  geo_region: Array<string | null>
  geo_city: FilterCity[]
  geo_operator: FilterOperator[]
  type: ProxyType[]
  protocol: Protocol[]
}

export interface Tariff {
  period: number
  /** Minimum price for the period: pass it unchanged to `client.order`. */
  price: Money
}

/** A purchased proxy (Client API `ProxyResource`). */
export interface Proxy {
  id: number
  login: string | null
  password: string | null
  protocol: Protocol
  host: string
  port: number
  geo_country: string
  geo_city: string | null
  geo_operator: string | null
  private: boolean
  /** `/rotate` URL with the proxy token; `null` when IP rotation on demand is not supported. Keep it secret. */
  rotate_ip_url: string | null
  /** Automatic IP rotation, minutes (0–60); `0` — off. */
  rotate_ip_freq: number
  /** Fixed intervals enforced by the provider; `null` when configurable via `rotate_ip_freq` or unsupported. */
  rotate_ip_freq_options: number[] | null
  city_rotation: boolean
  rotate_city_freq: CityRotationFreq
  start_at: string
  stop_at: string
}

export interface OrderProxyParams {
  filters?: OrderFilter
  period: number
  /** Must equal the current `price` of `client.tariffs()` for the same filters. */
  price: Money
}

export interface UpdateProxyParams {
  /** Minutes, 0–60; `0` — off. */
  rotateIpFreq?: number
  rotateCityFreq?: CityRotationFreq
}

export interface FingerprintProfiles {
  /** Values accepted by `setFingerprint`. */
  profiles: string[]
  /** `null` — the provider default. */
  current: string | null
}

// ----- sale -----

export interface CatalogTypePrice {
  type: ProxyType
  /** `null` — not in stock. */
  price: Money | null
}

export interface CatalogItem {
  country: string
  /** `shared`, then `private`. */
  types: CatalogTypePrice[]
  /** Periods 1, 7, 30 in this order. */
  periods: Array<{ period: 1 | 7 | 30; types: CatalogTypePrice[] }>
}

export interface Pool {
  filters: { geo_country: string; type: ProxyType }
  /** Proxies available at this price. */
  count: number
  /** Pass it unchanged to `sale.order` / `sale.batchOrder`. */
  price: Money
  period: Period
}

export interface PoolsParams {
  period?: Period
  /** `true` — only offers with city rotation. */
  cityRotation?: boolean
}

export interface OfferParams {
  filters: OfferFilter
  period: Period
  price: Money
  /** 1–10. */
  count: number
}

export interface Offer {
  geo_city: string[]
  geo_operator: string[]
  /** `null` when unknown. */
  rotate: { configurable: boolean; freq: number[] | null } | null
  network: Array<'3g' | '4g' | '5g'>
  vpn: boolean
  fingerprint_supported: boolean
}

export interface SaleOrderParams {
  filters?: OrderFilter
  period: Period
  /** A pool `price` from `sale.pools()`. */
  price: Money
  /** Showcase purchase: together with `referrerShopId`. */
  proxyId?: number
  referrerShopId?: string
}

export interface BatchOrderParams {
  filters?: OrderFilter
  period: Period
  price: Money
  /** 2–10. */
  count: number
}

export interface SubscribeParams {
  filters?: OrderFilter
  /** Absent = any period. */
  period?: Period
  email: string
}

/** Filters as the server stores them: every key present, empty list = any. */
export interface SaleFilters {
  geo_country: string[]
  geo_region: string[]
  geo_city: string[]
  geo_operator: string[]
  type: ProxyType[]
  protocol: Protocol[]
  city_rotation: boolean
}

export type BatchOrderStatus = 'new' | 'in_progress' | 'success' | 'low_balance' | 'out_of_stock' | 'failed' | 'expired' | 'timeout'

export interface BatchOrder {
  id: number
  user_id: number
  filters: SaleFilters
  period: Period
  price: Money
  count: number
  /** Always `new` in the create response. */
  status: BatchOrderStatus
  created_at: string
  updated_at: string
}

export interface Subscription {
  id: number
  user_id: number
  email: string
  filters: SaleFilters
  period: Period | null
  check_at: string | null
  satisfied_at: string | null
  created_at: string
  updated_at: string
}

export type DeferredOrderStatus = 'new' | 'pending' | 'success' | 'missing' | 'low_balance' | 'failed' | 'expired'

export interface DeferredOrdersParams {
  status?: DeferredOrderStatus
  /** `true` — only those updated within the last 30 minutes. */
  recent?: boolean
}

export interface DeferredOrder {
  id: number
  user_id: number
  payment_order_id: number | null
  shop_user_id: number | null
  proxy_id: number | null
  filters: SaleFilters
  period: Period
  price: Money
  test_allow_real: boolean
  status: DeferredOrderStatus
  order_id: number | null
  created_at: string
  updated_at: string
}

// ----- orders -----

export type ProlongStatus = 'success' | 'low_balance' | 'missing' | 'out_of_stock' | 'failed'

/** An order (`OrderResource`). */
export interface Order {
  id: number
  proxy_id: number
  user_id: number
  login: string
  password: string
  protocol: Protocol
  host: string
  port: number
  ip_version: 'IPv4' | 'IPv6'
  private: boolean
  geo_country: string
  geo_region: string | null
  geo_city: string | null
  geo_operator: string | null
  /** `null` unless the order supports configurable IP rotation. */
  rotate_ip_token: string | null
  rotate_ip_freq: number
  ip_rotated_at: string | null
  city_rotation: boolean
  rotate_city_freq: CityRotationFreq
  city_rotated_at: string | null
  credentials_changed_at: string | null
  credentials_change_seen_at: string | null
  fingerprint: string | null
  price: Money
  fee: Money
  income: Money
  bonus: Money | null
  /** Auto-renewal period, days; `null` — off. */
  prolong_period: number | null
  prolong_status: ProlongStatus | null
  prolong_order_id: number | null
  period: number
  batch_order_id: number | null
  stop_at: string
  created_at: string | null
  updated_at: string | null
}

export interface BonusTransaction {
  id: number
  bonus_id: number
  type: 'credit' | 'debit'
  kind: 'order'
  amount: Money
  before: Money
  after: Money
  order_id: number
  /** `Y-m-d H:i:s` in UTC+3, not ISO-8601. */
  created_at: string
}

export interface Cashback {
  id: number
  order_id: number
  percent: number | null
  refund: Money
  write_off: Money
  user_id: number | null
  created_at: string | null
  updated_at: string | null
}

/** An order of `orders.list()`: `Order` plus loaded relations. */
export interface BuyerOrder extends Order {
  proxy: { id: number; hostname: string | null }
  cashback: Cashback | null
  debit_bonus_transaction: BonusTransaction | null
  credit_bonus_transaction: BonusTransaction | null
}

export interface PageLinks {
  first: string
  last: string
  prev: string | null
  next: string | null
}

export interface PageMeta {
  current_page: number
  /** `null` on an empty page. */
  from: number | null
  last_page: number
  links: Array<{ url: string | null; label: string; page?: number | null; active: boolean }>
  path: string
  per_page: number
  /** `null` on an empty page. */
  to: number | null
  total: number
}

/** Laravel paginator. */
export interface Page<T> {
  data: T[]
  links: PageLinks
  meta: PageMeta
}

export interface OrdersListParams {
  /** Created at or after; prefer ISO-8601 with an offset (no offset = UTC+3). */
  from?: string
  /** Created at or before. */
  to?: string
  page?: number
}

export interface UpdateOrderParams {
  /** Minutes, 0–60; `0` — off. */
  rotateIpFreq?: number
  rotateCityFreq?: CityRotationFreq
  /** Auto-renewal period, days; `null` turns auto-renewal off. */
  prolongPeriod?: number | null
}

export interface OrderRotation {
  /** Seconds until the next rotation is allowed. */
  rotate_ip_available_in: number
}

export interface Credentials {
  protocol: Protocol
  host: string
  port: number
  login: string
  password: string
}

export interface ExternalIp {
  /** IPv4 or IPv6. */
  ip: string
}

/** A downloaded VPN configuration. */
export interface VpnConfig {
  /** `text/plain` (`.ovpn`) or `application/zip`. */
  contentType: string
  /** From `Content-Disposition`, e.g. `config.ovpn`; `null` when absent. */
  filename: string | null
  bytes: Uint8Array
}

export interface Change<T> {
  from: T
  to: T
}

export interface ProtocolChange {
  id: number
  order_id: number
  /** Changed attributes; apply the `to` values. Unchanged ones are absent. */
  changes: {
    protocol?: Change<Protocol>
    login?: Change<string>
    password?: Change<string>
    host?: Change<string>
    port?: Change<number>
    proxy_id?: Change<number>
  }
  created_at: string
  updated_at: string
}

export interface RecoverParams {
  /** Allow replacing the equipment or the proxy (changes the credentials) when a reboot does not help. */
  replaceAllowed: boolean
}

export interface ProxyRecovery {
  id: number
  order_id: number
  replace_allowed: boolean
  state: 'new' | 'precheck' | 'reboot' | 'postcheck' | 'replace'
  precheck: boolean | null
  reboot: 'success' | 'throttle' | 'fail' | null
  postcheck: boolean | null
  replace: 'equipment' | 'proxy' | 'out_of_stock' | null
  /** `null` unless replaced; `[]` when nothing changed. */
  replace_changes: { login?: Change<string>; password?: Change<string>; host?: Change<string>; port?: Change<number> } | [] | null
  /** `null` while in progress. */
  status: 'success' | 'fail' | 'expired' | null
  ticket_id: number | null
  /** Seconds until the next recovery is allowed. */
  available_in: number
  created_at: string | null
  updated_at: string | null
}

export interface FeedbackParams {
  /** `true` — good, `false` — bad. */
  rating?: boolean
  /** 4–255 characters. */
  review?: string
}

export interface Feedback {
  id: number
  order_id: number
  rating: boolean | null
  review: string | null
  created_at: string
  updated_at: string
}

// ----- account -----

/** Money balance record. Amounts are JSON numbers here (the API's exception). */
export interface Payment {
  id: number
  id_user: number
  spent: number
  income_usd: number
  income_now: number
  created_at: string | null
  updated_at: string | null
  balance: number
}

export interface Bonus {
  id: number
  user_id: number
  balance: Money
  created_at: string | null
  updated_at: string | null
}

export interface Balances {
  /** `null` if the user has no balance record. */
  payment: Payment | null
  /** `null` until the first bonus. */
  bonus: Bonus | null
}

export interface BalanceCheck {
  enough: boolean
  lack: Money
  bonus_usage: Money
  bonus_left: Money
  bonus_credit: Money
  balance_usage: Money
  balance_left: Money
}

export interface Fee {
  /** Percent of the buyer price (a number). */
  percent: number
  /** Minimum fee and minimum price of one proxy. */
  min: Money
}
