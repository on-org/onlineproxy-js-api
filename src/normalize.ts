/** Client-side normalisation of server quirks and request encoding shared by the sections. */
import type { OrderFilter, ProxyFilter } from './types'

/** A list that may arrive as an object with numeric keys (`{"0":"RU","2":"BG"}`): its values, in order. */
export function list<T>(value: readonly T[] | Record<string, T> | null | undefined): T[] {
  if (Array.isArray(value)) return [...value]
  if (value && typeof value === 'object') return Object.values(value)
  return []
}

/** `ProxyFilter` → wire keys (`geo_country`, …). Empty lists are dropped. */
export function filterWire(filter: OrderFilter | undefined): Record<string, string[] | boolean> {
  const out: Record<string, string[] | boolean> = {}
  if (!filter) return out
  const keys: Array<[keyof ProxyFilter, string]> = [
    ['geoCountry', 'geo_country'],
    ['geoRegion', 'geo_region'],
    ['geoCity', 'geo_city'],
    ['geoOperator', 'geo_operator'],
    ['type', 'type'],
    ['protocol', 'protocol'],
  ]
  for (const [from, to] of keys) {
    const values = filter[from]
    if (values?.length) out[to] = [...values]
  }
  if (filter.cityRotation !== undefined) out.city_rotation = filter.cityRotation
  return out
}

/** Drop `undefined` values (`null` stays: it is meaningful in some bodies, e.g. `prolong_period`). */
export function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>
}

/** A path id: a positive integer, else `TypeError` (never sent to the server). */
export function pathId(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`Expected a positive integer id, got ${String(value)}`)
  return value
}
