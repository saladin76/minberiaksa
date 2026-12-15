/**
 * A tiny in-process cache for read-mostly public data.
 *
 * The database is a long round trip from the server (~130 ms per query, and
 * Prisma runs each relation as a further query), so the public project page,
 * which chained several uncached reads, took about 0.9 s to render on an idle
 * server. These reads change only when an editor saves in the dashboard, so a
 * short TTL is enough. Same rules as `findPublishedCampaignRows`: production
 * only (tests and development always read fresh), a failed read is never
 * served from the cache, and every caller gets the shared value back.
 */
const store = new Map<string, { expires: number; value: Promise<unknown> }>();

export function memoTtl<Args extends unknown[], T>(name: string, ttlMs: number, read: (...args: Args) => Promise<T>): (...args: Args) => Promise<T> {
  return async (...args: Args): Promise<T> => {
    if (process.env.NODE_ENV !== "production") return read(...args);
    const key = `${name}:${JSON.stringify(args)}`;
    const now = Date.now();
    const hit = store.get(key);
    if (hit && hit.expires > now) return hit.value as Promise<T>;
    if (store.size > 500) store.clear();
    const value = read(...args);
    store.set(key, { expires: now + ttlMs, value });
    value.catch(() => { if (store.get(key)?.value === value) store.delete(key); });
    return value;
  };
}

export function clearTtlMemos(): void { store.clear(); }
