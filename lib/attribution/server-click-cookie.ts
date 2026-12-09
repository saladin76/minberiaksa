/**
 * The ad click id, kept by the SERVER.
 *
 * The browser keeps `fbclid` in cookies written by JavaScript (`lib/attribution/client-payload.ts`,
 * and Meta's own pixel for `_fbc`). Safari and every iOS browser expire a script-written cookie
 * after 7 days, and after 24 hours when the visit arrived through a decorated ad link, which is
 * exactly an ad click. A donor who taps an ad on an iPhone and gives two days later therefore
 * reached Meta's Conversions API with no click id, or with one rebuilt at donation time and stamped
 * with the wrong click time.
 *
 * A cookie set by the response itself is not subject to that cap, and `HttpOnly` keeps any script
 * from rewriting (and so re-capping) it. The proxy writes it when a page request carries `fbclid`;
 * the donation routes read it back. It holds the click id and the moment it was first seen, nothing
 * else, and it is never written for a visitor who has refused tracking.
 *
 * Pure on purpose: no Next imports, so the proxy, the routes and the compiled tests share it.
 */

export const FBC_SHADOW_COOKIE = "ala_fbc_s";
/** The site's own attribution window (MAX_AGE_DAYS in client-payload.ts). */
export const FBC_SHADOW_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const MAX_AGE_MS = FBC_SHADOW_MAX_AGE_SECONDS * 1000;
/** A regenerated `fbc` is replaced only when it is later than the true first sighting by more than this. */
const SAME_SIGHTING_MS = 60_000;

/** Real click ids are URL-safe tokens; anything else (an unresolved ad macro, junk) is not stored.
 *  The length cap keeps the Set-Cookie header small: nginx answers 502 when response headers
 *  outgrow its proxy buffer (see the note on `alternateLinks` in proxy.ts). */
const FBCLID = /^[A-Za-z0-9_-]{16,400}$/;

export function validFbclid(value: string | null | undefined): value is string {
  return typeof value === "string" && FBCLID.test(value);
}

export type ServerClick = { fbclid: string; seenAtMs: number };

export function parseFbcShadow(value: string | null | undefined, nowMs = Date.now()): ServerClick | null {
  if (typeof value !== "string") return null;
  const dot = value.indexOf(".");
  if (dot !== 13) return null;
  const seenAtMs = Number(value.slice(0, dot));
  const fbclid = value.slice(dot + 1);
  if (!Number.isSafeInteger(seenAtMs) || !validFbclid(fbclid)) return null;
  if (seenAtMs > nowMs + 5 * 60_000 || nowMs - seenAtMs > MAX_AGE_MS) return null;
  return { fbclid, seenAtMs };
}

/** GPC / DNT / an explicit refusal: the same signals the browser-side capture honours. */
export function trackingRefused(headers: { get(name: string): string | null }): boolean {
  if (headers.get("sec-gpc") === "1" || headers.get("dnt") === "1") return true;
  return /(?:^|;\s*)(?:analytics_consent|tracking_consent)=(?:denied|rejected|false|0)(?:;|$)/i.test(headers.get("cookie") ?? "");
}

/**
 * The cookie value to set for this page request, or null to leave the cookie alone.
 * The same click seen again keeps its ORIGINAL time: the click time is what Meta's 7-day window is
 * measured from, so a reload of the landing URL must not make an old click look new.
 */
export function fbcShadowToSet(urlFbclid: string | null | undefined, currentCookie: string | null | undefined, refused: boolean, nowMs = Date.now()): string | null {
  if (refused || !validFbclid(urlFbclid)) return null;
  if (parseFbcShadow(currentCookie, nowMs)?.fbclid === urlFbclid) return null;
  return `${nowMs}.${urlFbclid}`;
}

/** The cookie's value out of a raw `Cookie` header. The donation routes are also called with plain
 *  `Request` objects (the recurring hand-off, the test harness), which have no `.cookies` jar. */
export function fbcShadowFromCookieHeader(header: string | null | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === FBC_SHADOW_COOKIE) {
      const raw = part.slice(eq + 1).trim();
      try { return decodeURIComponent(raw); } catch { return raw; }
    }
  }
  return undefined;
}

function clickOf(fbc: unknown): { fbclid: string; atMs: number } | null {
  if (typeof fbc !== "string") return null;
  const match = /^fb\.\d\.(\d{10,13})\.(.+)$/.exec(fbc.trim());
  if (!match) return null;
  return { fbclid: match[2], atMs: Number(match[1].length === 10 ? `${match[1]}000` : match[1]) };
}

/**
 * Completes a donation's attribution from the server-kept click.
 *  - no click id from the browser: the server's is used (the script cookies had expired);
 *  - the same click, but `fbc` missing or stamped later than its first sighting: the true time is restored;
 *  - a different click from the browser: left exactly as sent.
 */
export function applyServerClick<T extends Record<string, unknown>>(attribution: T, shadowCookie: string | null | undefined, nowMs = Date.now()): T {
  const server = parseFbcShadow(shadowCookie, nowMs);
  if (!server) return attribution;
  const serverFbc = `fb.1.${server.seenAtMs}.${server.fbclid}`;
  const sent = clickOf(attribution.fbc);
  const sentFbclid = typeof attribution.fbclid === "string" && attribution.fbclid.trim() ? attribution.fbclid.trim() : sent?.fbclid;
  if (!sentFbclid) return { ...attribution, fbclid: server.fbclid, fbc: serverFbc };
  if (sentFbclid !== server.fbclid) return attribution;
  if (!sent || sent.fbclid !== server.fbclid || sent.atMs > server.seenAtMs + SAME_SIGHTING_MS) return { ...attribution, fbclid: server.fbclid, fbc: serverFbc };
  return attribution;
}
