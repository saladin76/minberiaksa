import { isCountryCode } from "./extra-pixels";

/**
 * The country that decides which extra Meta pixels receive a server-side event.
 *
 * The browser scopes its pixels by the visitor's IP country, so the server must use the same signal
 * or one conversion can reach two different pixels (browser event to one, Conversion API event to
 * another, and no deduplication between them). The IP stored with the donation is looked up first;
 * the donor profile country (phone dial code first) is only the fallback when the IP gives no answer.
 * The profile country still goes to Meta as match data: only the pixel choice changes.
 */
export async function resolveFanoutCountry(
  clientIp: string | null | undefined,
  profileCountry: string | null | undefined,
  lookup: (ip: string) => Promise<{ countryCode: string } | null>,
): Promise<string | null> {
  const ip = typeof clientIp === "string" ? clientIp.trim() : "";
  if (ip) {
    try {
      const geo = await lookup(ip);
      const code = geo?.countryCode?.trim().toUpperCase();
      if (code && code !== "XX" && isCountryCode(code)) return code;
    } catch { /* no answer: fall back below */ }
  }
  const fallback = typeof profileCountry === "string" ? profileCountry.trim().toUpperCase() : "";
  return fallback !== "XX" && isCountryCode(fallback) ? fallback : null;
}
