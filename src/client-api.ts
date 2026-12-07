import type { RequestFn } from './client'
import { compact, filterWire, list, pathId } from './normalize'
import type {
  AvailableFilters,
  Balance,
  FilterCity,
  FilterOperator,
  FingerprintProfiles,
  OrderProxyParams,
  Protocol,
  Proxy,
  ProxyFilter,
  ProxyType,
  Tariff,
  UpdateProxyParams,
} from './types'

type Listish<T> = T[] | Record<string, T>

interface FiltersWire {
  geo_country: Listish<string | null>
  geo_region: Listish<string | null>
  geo_city: Listish<FilterCity>
  geo_operator: Listish<FilterOperator>
  type: Listish<ProxyType>
  protocol: Listish<Protocol>
}

/** Client API (`client/v1`): `client.client`. */
export class ClientApi {
  readonly #request: RequestFn

  constructor(request: RequestFn) {
    this.#request = request
  }

  /** Account balance in USD. */
  async balance(): Promise<Balance> {
    return this.#request<Balance>('GET', 'client/v1/balance')
  }

  /** Filter values of proxies available for purchase under `filter`. Lists are normalized to arrays. */
  async filters(filter?: ProxyFilter): Promise<AvailableFilters> {
    const res = await this.#request<FiltersWire>('GET', 'client/v1/filters', { query: filterWire(filter) })
    return {
      geo_country: list(res.geo_country),
      geo_region: list(res.geo_region),
      geo_city: list(res.geo_city),
      geo_operator: list(res.geo_operator),
      type: list(res.type),
      protocol: list(res.protocol),
    }
  }

  /** Periods available under `filter` with their current minimum price. `[]` when nothing is available. */
  async tariffs(filter?: ProxyFilter): Promise<Tariff[]> {
    return this.#request<Tariff[]>('GET', 'client/v1/tariffs', { query: filterWire(filter) })
  }

  /**
   * Buys one proxy and charges the balance. `price` must equal the current tariff price for `period` and the same
   * filters. Not idempotent. 400 (`ApiError`) when nothing matches, the price differs, or the balance is low.
   */
  async order({ filters, period, price }: OrderProxyParams): Promise<Proxy> {
    const wire = filterWire(filters)
    return this.#request<Proxy>('POST', 'client/v1/order', {
      body: compact({ filters: Object.keys(wire).length ? wire : undefined, period, price }),
    })
  }

  /** Your active proxies, or with `expired: true` the finished ones. No pagination, no guaranteed order. */
  async proxies({ expired }: { expired?: boolean } = {}): Promise<Proxy[]> {
    return this.#request<Proxy[]>('GET', 'client/v1/proxies', { query: { expired } })
  }

  /** One proxy, in any state. */
  async proxy(id: number): Promise<Proxy> {
    return this.#request<Proxy>('GET', `client/v1/proxies/${pathId(id)}`)
  }

  /** Changes the automatic IP / city rotation frequency; `0` disables it. Returns the updated proxy. */
  async updateProxy(id: number, { rotateIpFreq, rotateCityFreq }: UpdateProxyParams = {}): Promise<Proxy> {
    return this.#request<Proxy>('PUT', `client/v1/proxies/${pathId(id)}`, {
      body: compact({ rotate_ip_freq: rotateIpFreq, rotate_city_freq: rotateCityFreq }),
    })
  }

  /** Queues a change of the proxy server within the city (once per 180 s per proxy). */
  async rotateCity(id: number): Promise<true> {
    await this.#request('POST', `client/v1/proxies/${pathId(id)}/rotate-city`)
    return true
  }

  /** TCP-fingerprint profiles of a private proxy and the current one. */
  async fingerprintProfiles(id: number): Promise<FingerprintProfiles> {
    return this.#request<FingerprintProfiles>('GET', `client/v1/proxies/${pathId(id)}/fingerprint-profiles`)
  }

  /** Sets the TCP-fingerprint profile (one of `fingerprintProfiles().profiles`), or resets it with `null`. */
  async setFingerprint(id: number, value: string | null): Promise<true> {
    await this.#request('PUT', `client/v1/proxies/${pathId(id)}/fingerprint`, { body: { fingerprint: value } })
    return true
  }

  /**
   * Queues an IP rotation by the proxy's rotation token, once per 120 s per proxy. Pass the `token` of `rotate_ip_url`
   * or the whole `rotate_ip_url`. Sends no bearer token.
   */
  async rotate(tokenOrUrl: string): Promise<true> {
    const token = /^https?:\/\//i.test(tokenOrUrl) ? (new URL(tokenOrUrl).searchParams.get('token') ?? '') : tokenOrUrl
    await this.#request('GET', 'client/v1/rotate', { query: { token }, auth: false })
    return true
  }
}
