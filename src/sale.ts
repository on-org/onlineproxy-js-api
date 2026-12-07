import type { RequestFn } from './client'
import { compact, filterWire } from './normalize'
import type {
  BatchOrder,
  BatchOrderParams,
  CatalogItem,
  DeferredOrder,
  DeferredOrdersParams,
  Offer,
  OfferParams,
  Order,
  OrderFilter,
  Pool,
  PoolsParams,
  ProxyFilter,
  SaleOrderParams,
  SubscribeParams,
  Subscription,
} from './types'

/** `filters` for a JSON body: omitted when empty. */
function bodyFilters(filters: OrderFilter | undefined): Record<string, unknown> | undefined {
  const wire = filterWire(filters)
  return Object.keys(wire).length ? wire : undefined
}

/** Catalog and purchases (`v1/sale`, `v1/deferred-orders`): `client.sale`. */
export class SaleApi {
  readonly #request: RequestFn

  constructor(request: RequestFn) {
    this.#request = request
  }

  /** Public price overview per country (no token needed). */
  async catalog(): Promise<CatalogItem[]> {
    return this.#request<CatalogItem[]>('GET', 'v1/sale/catalog', { auth: false })
  }

  /** Country codes enabled for the catalog, sorted (no token needed). Not a list of countries in stock. */
  async countries(): Promise<string[]> {
    const res = await this.#request<{ data: string[] }>('GET', 'v1/sale/countries', { auth: false })
    return res.data
  }

  /** Sale pools: one item per period, country, type and price, with the stock at that price. */
  async pools(filter?: ProxyFilter, { period, cityRotation }: PoolsParams = {}): Promise<Pool[]> {
    const res = await this.#request<{ data: Pool[] }>('GET', 'v1/sale/pools', {
      query: { ...filterWire(filter), period, city_rotation: cityRotation },
    })
    return res.data
  }

  /** What `count` purchases of the pool (`filters.type`, `period`, `price`) would get. */
  async offer({ filters, period, price, count }: OfferParams): Promise<Offer> {
    return this.#request<Offer>('GET', 'v1/sale/offer', {
      query: { filters: { ...filterWire({ ...filters, type: undefined }), type: filters.type }, period, price, count },
    })
  }

  /**
   * Buys one proxy from the pool with this `period` and `price` (bonus balance first, then money). Showcase purchase:
   * `proxyId` with `referrerShopId`. 400 `Insufficient funds.` / `No proxies available to order`.
   */
  async orderMany({ filters, period, price, proxyId, referrerShopId }: SaleOrderParams): Promise<Order> {
    const res = await this.#request<{ data: Order }>('POST', 'v1/sale/order', {
      body: compact({ filters: bodyFilters(filters), period, price, proxy_id: proxyId, referrer_shop_id: referrerShopId }),
    })
    return res.data
  }

  /** Queues the purchase of `count` (2–10) proxies from one pool; bought by a background job. */
  async batchOrder({ filters, period, price, count }: BatchOrderParams): Promise<BatchOrder> {
    const res = await this.#request<{ data: BatchOrder }>('POST', 'v1/sale/batchOrder', {
      body: compact({ filters: bodyFilters(filters), period, price, count }),
    })
    return res.data
  }

  /** E-mail notification once matching proxies are in stock. An identical open subscription is returned as is. */
  async subscribe({ filters, period, email }: SubscribeParams): Promise<Subscription> {
    const res = await this.#request<{ data: Subscription }>('POST', 'v1/sale/order/subscriptions', {
      body: compact({ filters: bodyFilters(filters), period, email }),
    })
    return res.data
  }

  /** Your deferred orders (not paginated). */
  async deferredOrders({ status, recent }: DeferredOrdersParams = {}): Promise<DeferredOrder[]> {
    const res = await this.#request<{ data: DeferredOrder[] }>('GET', 'v1/deferred-orders', { query: { status, recent } })
    return res.data
  }

  /** Saves a purchase to run after a balance top-up that references it. No debit now. */
  async createDeferredOrder({ filters, period, price, proxyId, referrerShopId }: SaleOrderParams): Promise<DeferredOrder> {
    const res = await this.#request<{ data: DeferredOrder }>('POST', 'v1/deferred-orders', {
      body: compact({ filters: bodyFilters(filters), period, price, proxy_id: proxyId, referrer_shop_id: referrerShopId }),
    })
    return res.data
  }
}
