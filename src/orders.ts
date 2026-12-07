import type { DownloadFn, RequestFn } from './client'
import { compact, pathId } from './normalize'
import type {
  BuyerOrder,
  Credentials,
  ExternalIp,
  Feedback,
  FeedbackParams,
  Order,
  OrderRotation,
  OrdersListParams,
  Page,
  Protocol,
  ProtocolChange,
  ProxyRecovery,
  RecoverParams,
  UpdateOrderParams,
  VpnConfig,
} from './types'

/** Bought orders (`v1/orders`, `v1/proxy-recoveries`): `client.orders`. */
export class OrdersApi {
  readonly #request: RequestFn
  readonly #download: DownloadFn

  constructor(request: RequestFn, download: DownloadFn) {
    this.#request = request
    this.#download = download
  }

  /** Your orders, newest first, 15 per page. `from`/`to` filter by creation time (inclusive). */
  async list({ from, to, page }: OrdersListParams = {}): Promise<Page<BuyerOrder>> {
    return this.#request<Page<BuyerOrder>>('GET', 'v1/orders/buyer', { query: { from, to, page } })
  }

  /** Changes rotation intervals and auto-renewal; omitted fields keep their values. */
  async update(id: number, { rotateIpFreq, rotateCityFreq, prolongPeriod }: UpdateOrderParams = {}): Promise<Order> {
    const res = await this.#request<{ data: Order }>('PUT', `v1/orders/${pathId(id)}`, {
      body: compact({ rotate_ip_freq: rotateIpFreq, rotate_city_freq: rotateCityFreq, prolong_period: prolongPeriod }),
    })
    return res.data
  }

  /** Queues an IP rotation (once per 60 s per order). Returns the seconds until the next one is allowed. */
  async rotate(id: number): Promise<OrderRotation> {
    return this.#request<OrderRotation>('POST', `v1/orders/${pathId(id)}/rotate`)
  }

  /** Current connection settings of an active order (10 requests per minute per user). */
  async credentials(id: number): Promise<Credentials> {
    const res = await this.#request<{ data: Credentials }>('GET', `v1/orders/${pathId(id)}/credentials`)
    return res.data
  }

  /** The IP address seen through the proxy (can take ~10 s). */
  async externalIp(id: number): Promise<ExternalIp> {
    return this.#request<ExternalIp>('GET', `v1/orders/${pathId(id)}/external-ip`)
  }

  /** Downloads the OpenVPN configuration: `.ovpn` (`text/plain`) or a zip, depending on the provider. */
  async vpnConfig(id: number): Promise<VpnConfig> {
    return this.#download(`v1/orders/${pathId(id)}/vpn-config`)
  }

  /** Switches the proxy to another protocol (at most twice per order). Apply the `to` values of `changes`. */
  async changeProtocol(id: number, protocol: Protocol): Promise<ProtocolChange> {
    const res = await this.#request<{ data: ProtocolChange }>('POST', `v1/orders/${pathId(id)}/protocol-change`, {
      body: { protocol },
    })
    return res.data
  }

  /** Queues a recovery of a non-working private proxy. Poll it with `recovery(id)`. */
  async recover(id: number, { replaceAllowed }: RecoverParams): Promise<ProxyRecovery> {
    const res = await this.#request<{ data: ProxyRecovery }>('POST', `v1/orders/${pathId(id)}/recover`, {
      body: { replace_allowed: replaceAllowed },
    })
    return res.data
  }

  /** A recovery; poll until `status` is not `null`. */
  async recovery(recoveryId: number): Promise<ProxyRecovery> {
    const res = await this.#request<{ data: ProxyRecovery }>('GET', `v1/proxy-recoveries/${pathId(recoveryId)}`)
    return res.data
  }

  /** Creates the order feedback, or updates it (omitted fields keep their values). */
  async feedback(id: number, { rating, review }: FeedbackParams): Promise<Feedback> {
    const res = await this.#request<{ data: Feedback }>('POST', `v1/orders/${pathId(id)}/feedback`, {
      body: compact({ rating, review }),
    })
    return res.data
  }
}
