import type { RequestFn } from './client'
import type { BalanceCheck, Balances, Fee } from './types'

/** Balances and configuration (`v1/user`, `v1/config`): `client.account`. */
export class AccountApi {
  readonly #request: RequestFn

  constructor(request: RequestFn) {
    this.#request = request
  }

  /** Money and bonus balances. The money amounts are JSON numbers here. */
  async payment(): Promise<Balances> {
    const res = await this.#request<{ data: Balances }>('GET', 'v1/user/payment')
    return res.data
  }

  /** Whether the balances cover `count` proxies at `price` each, and how the payment would be split. */
  async checkBalance(price: string, count: number): Promise<BalanceCheck> {
    const res = await this.#request<{ data: BalanceCheck }>('GET', 'v1/user/payment/check-balance', { query: { price, count } })
    return res.data
  }

  /** Rental periods, days (deprecated by the server; prefer `sale.pools`). */
  async periods(): Promise<number[]> {
    const res = await this.#request<{ data: number[] }>('GET', 'v1/config/periods')
    return res.data
  }

  /** Service fee included in catalog prices. */
  async fee(): Promise<Fee> {
    const res = await this.#request<{ data: Fee }>('GET', 'v1/config/fee')
    return res.data
  }
}
