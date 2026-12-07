// Runs the BUILT package (ESM and CJS) on the current Node with a fake fetch.
// CI uses it on the Node floor (18), where the dev toolchain (vitest, tsup) no longer runs.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const fetch = async (url, init) => {
  assert.equal(init.headers.Authorization, 'Bearer k')
  assert.equal(init.headers.Accept, 'application/json')
  assert.equal(url, 'https://api.test/api/client/v1/filters?geo_country%5B%5D=DE&lang=en')
  return new Response('{"geo_country":{"0":"DE","2":"US"},"geo_region":[],"geo_city":[],"geo_operator":[],"type":["private"],"protocol":["http"]}')
}

const esm = await import('../dist/index.js')
const cjs = createRequire(import.meta.url)('../dist/index.cjs')
for (const [name, mod] of [['esm', esm], ['cjs', cjs]]) {
  assert.equal(mod.default, mod.OnlineProxy, `${name}: default export`)
  const client = new mod.OnlineProxy({ apiKey: 'k', baseUrl: 'https://api.test/api/', lang: 'en', fetch })
  assert.deepEqual((await client.client.filters({ geoCountry: ['DE'] })).geo_country, ['DE', 'US'])
  const mock = new mod.MockOnlineProxy()
  const mocked = mock.client()
  const proxy = await mocked.client.order({ filters: { geoCountry: ['DE'] }, period: 1, price: '2.50' })
  assert.equal(await mocked.client.rotate(proxy.rotate_ip_url), true)
  await assert.rejects(mocked.client.rotate(proxy.rotate_ip_url), mod.RateLimitError)
  mock.advanceClock(120)
  assert.equal(await mocked.client.rotate(proxy.rotate_ip_url), true)
  console.log(`${name}: ok`)
}
