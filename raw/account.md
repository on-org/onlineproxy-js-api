# Account

> Money and bonus balances, purchase check, rental periods and the service fee — client.account.

All methods can raise `AuthError`, `BannedError`, `RateLimitError` and `TransportError`.

## payment

Money and bonus balances.

```ts
payment(): Promise<{ payment: Payment | null; bonus: Bonus | null }>
```

`Payment`: `{ id, id_user, spent, income_usd, income_now, created_at, updated_at, balance }` — the amounts are JSON **numbers** here, unlike everywhere else. `Bonus`: `{ id, user_id, balance, created_at, updated_at }` with `balance` a decimal string; `null` until the first bonus. For the money balance as a string use [`client.balance()`](/client#balance).

```ts
const { payment, bonus } = await client.account.payment()
```

## checkBalance

Whether the balances cover `count` proxies at `price` each, and how the payment would be split (bonus balance first).

```ts
checkBalance(price: string, count: number): Promise<BalanceCheck>
```

<table>
<thead>
  <tr>
    <th>
      Param
    </th>
    
    <th>
      Type
    </th>
    
    <th>
      Description
    </th>
  </tr>
</thead>

<tbody>
  <tr>
    <td>
      <code>
        price
      </code>
    </td>
    
    <td>
      <code>
        string
      </code>
    </td>
    
    <td>
      Price of one proxy, USD.
    </td>
  </tr>
  
  <tr>
    <td>
      <code>
        count
      </code>
    </td>
    
    <td>
      <code>
        number
      </code>
    </td>
    
    <td>
      1–10.
    </td>
  </tr>
</tbody>
</table>

`BalanceCheck`: `{ enough, lack, bonus_usage, bonus_left, bonus_credit, balance_usage, balance_left }`, amounts as decimal strings.

```ts
const { enough, lack } = await client.account.checkBalance('2.50', 3)
```

Errors: `ValidationError`, `ApiError` with `status` 200 for a billing error (`Payment not found!`).

## periods

Rental periods in days. Deprecated by the server: prefer [`sale.pools()`](/sale#pools).

```ts
periods(): Promise<number[]>
```

```ts
const periods = await client.account.periods() // [1, 7, 14, 30]
```

## fee

The service fee included in catalog prices: `percent` of the price, at least `min`. Purchases below `min` are refused.

```ts
fee(): Promise<{ percent: number; min: string }>
```

```ts
const { percent, min } = await client.account.fee()
```
