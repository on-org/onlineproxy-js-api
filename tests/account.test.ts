/** `client.account` through a fake transport with the captures as answers. */
import { describe, expect, it } from 'vitest'
import { fakeClient, fixture, path, query } from './helpers'

describe('account', () => {
  it('payment: GET v1/user/payment; amounts are numbers, bonus may be null', async () => {
    const { client, last } = fakeClient([{ json: fixture('get_api_v1_user_payment_200') }])
    const balances = await client.account.payment()
    expect(balances.payment).toMatchObject({ balance: 97.5, spent: 2.5, income_usd: 0 })
    expect(balances.bonus).toBeNull()
    expect(path(last())).toBe('v1/user/payment')
  })

  it('checkBalance: GET v1/user/payment/check-balance?price&count', async () => {
    const { client, calls } = fakeClient([
      { json: fixture('get_api_v1_user_payment_check-balance_200') },
      { status: 422, json: fixture('get_api_v1_user_payment_check-balance_422') },
    ])
    await expect(client.account.checkBalance('1.00', 1)).resolves.toMatchObject({ enough: true, lack: '0.00', balance_left: '96.50' })
    expect(path(calls[0]!)).toBe('v1/user/payment/check-balance')
    expect(query(calls[0]!)).toEqual([
      ['price', '1.00'],
      ['count', '1'],
    ])
    await expect(client.account.checkBalance('', 0)).rejects.toMatchObject({ name: 'ValidationError', errors: { count: ['The count field is required.'] } })
  })

  it('periods: GET v1/config/periods, unwrapped', async () => {
    const { client, last } = fakeClient([{ json: fixture('get_api_v1_config_periods_200') }])
    await expect(client.account.periods()).resolves.toEqual([1, 7, 14])
    expect(path(last())).toBe('v1/config/periods')
  })

  it('fee: GET v1/config/fee; percent a number, min a string', async () => {
    const { client, last } = fakeClient([{ json: fixture('get_api_v1_config_fee_200') }])
    await expect(client.account.fee()).resolves.toEqual({ percent: 30, min: '0.30' })
    expect(path(last())).toBe('v1/config/fee')
  })
})
