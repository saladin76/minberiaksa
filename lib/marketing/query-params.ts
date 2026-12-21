import type { NextRequest } from "next/server";

/**
 * Reading a number out of a query string, without the trap.
 *
 * Six marketing-intelligence routes each carried their own copy of this:
 *
 *     const raw = Number(searchParams.get(key));
 *     return Number.isFinite(raw) ? clamp(raw) : fallback;
 *
 * `searchParams.get` answers `null` for a parameter that is not there, and
 * `Number(null)` is `0`, which is finite — so the fallback was unreachable
 * whenever the caller left the parameter out, and the value clamped to the
 * minimum instead. `?days=` and `?days=abc` behaved differently from each
 * other for the same reason: the empty string is also 0, while "abc" is NaN
 * and did reach the fallback.
 *
 * The effect was quiet and wrong in the usual direction: a window meant to
 * default to 7 days looked at today only, and a `limit` meant to default to
 * 100 returned a single row. The dashboard passes both explicitly so its
 * screens were right; anything calling the API plainly was not. It cost an
 * evening in December 2026, when site-vs-platform answered for one day and
 * read as "no data".
 *
 * Here the raw string decides: absent, empty or not a number means fallback.
 */
export function numberParam(
  request: NextRequest,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = request.nextUrl.searchParams.get(key);
  if (raw === null || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}
