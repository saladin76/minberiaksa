/**
 * Short-lived in-process cache for the recurring-donations dashboard's read-only
 * aggregates (stats, chart, calendar, health, countries).
 *
 * Each of those routes runs many queries against a database that is ~130 ms away,
 * and the page fires all of them on every load, so an admin reopening the page or
 * switching a filter back and forth paid for the same figures again. A few seconds
 * of staleness is acceptable for dashboard totals; anything the admin has just
 * changed asks for `fresh=1`, which bypasses the cache and refills it.
 *
 * Production only (tests and development always read fresh); callers authorise
 * the request first, so the cache never decides who may read what.
 */
const isProduction = () => typeof process !== "undefined" && process.env?.NODE_ENV === "production";
const store = new Map<string, { expires: number; body: unknown }>();

export function adminCacheKey(searchParams: URLSearchParams): string {
  const pairs = [...searchParams.entries()].filter(([name]) => name !== "fresh").sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  return JSON.stringify(pairs);
}

export function isFreshRequest(searchParams: URLSearchParams): boolean {
  return searchParams.get("fresh") === "1";
}

export function adminCacheGet<T>(name: string, key: string): T | undefined {
  if (!isProduction()) return undefined;
  const hit = store.get(`${name}:${key}`);
  return hit && hit.expires > Date.now() ? (hit.body as T) : undefined;
}

export function adminCacheSet(name: string, key: string, body: unknown, ttlMs: number): void {
  if (!isProduction()) return;
  if (store.size > 300) store.clear();
  store.set(`${name}:${key}`, { expires: Date.now() + ttlMs, body });
}

export function clearAdminCache(): void { store.clear(); }
