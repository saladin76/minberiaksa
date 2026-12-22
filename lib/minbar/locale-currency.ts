/**
 * Which currency a visitor is quoted, before and after they choose one.
 *
 * The order, as the owner set it on 2026-12-22:
 *
 *  1. A currency the visitor picked themselves always wins, in any language.
 *  2. Otherwise the Turkish pages are quoted in lira. Switching the site to
 *     Turkish moves the quote at once, which is the point: it used to take
 *     finding the switcher, and on the Ramadan schedule page that switcher was
 *     the second most-clicked element on the page.
 *  3. Otherwise the visitor's country decides, as it already did: `proxy.ts`
 *     reads it from the edge headers on the first request and writes the
 *     cookie before the page renders.
 *  4. With no country, or a country whose currency the site does not offer,
 *     dollars.
 *
 * Only Turkish overrides the country. Someone in Turkey reading the Arabic
 * pages keeps the lira their country gave them rather than being moved to
 * dollars, which is why the rule is not simply "the language decides".
 */

/** Languages quoted in a currency of their own, whatever the country says. */
const BY_LOCALE: Record<string, string> = { tr: "TRY" };

/**
 * Set when the visitor picks a currency themselves, or opens a link carrying
 * `?currency=`. Its presence is what makes their choice outlast a language
 * change; the cookie alone cannot say that, because `proxy.ts` writes one from
 * their country without them asking.
 */
export const CURRENCY_CHOICE_COOKIE = "mia_ccy_choice";

/** The currency a language is quoted in, or "" where the country decides. */
export function currencyForLocale(locale: string | null | undefined): string {
  const key = (locale ?? "").toLowerCase().split("-")[0];
  return BY_LOCALE[key] ?? "";
}

/** The locale in a site path such as `/tr/bagislar`, or "" off the public site. */
export function localeFromPath(pathname: string | null | undefined): string {
  const segment = (pathname ?? "").split("/")[1] ?? "";
  return /^[a-z]{2}(-[a-z]{2})?$/i.test(segment) ? segment.toLowerCase() : "";
}

/**
 * The currency to quote, given everything known about this visitor.
 *
 * `chosen` is the currency cookie ("DEFAULT" or empty when unset), `picked`
 * whether they chose it themselves. Returns "" to mean "no opinion", which the
 * dashboard needs: there "DEFAULT" is its own instruction — show each row in
 * the currency it was taken in rather than converting it.
 */
export function resolveCurrency({ pathname, chosen, picked }: { pathname: string | null | undefined; chosen: string | null | undefined; picked: boolean }): string {
  const saved = chosen && chosen !== "DEFAULT" ? chosen : "";
  const locale = localeFromPath(pathname);
  if (!locale) return saved;            // off the public site: leave it alone
  if (picked && saved) return saved;    // their own choice, in any language
  return currencyForLocale(locale) || saved || "USD";
}
