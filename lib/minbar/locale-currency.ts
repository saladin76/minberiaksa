/**
 * The currency a visitor is offered before they have chosen one.
 *
 * Until now every visitor was given USD: the currency selector wrote "USD"
 * into the cookie for a year the first time any page loaded, so someone
 * reading the site in Turkish was quoted dollars and had to go and find the
 * switcher. On the Ramadan schedule page that switcher was the second
 * most-clicked element on the page, which is what that looks like from the
 * visitor's side.
 *
 * A currency the visitor picks themselves always wins: choosing one writes the
 * cookie, and a cookie is never overridden here. No cookie means they have not
 * chosen, so the language decides — including after they switch it.
 */

/** Locales whose readers are quoted something other than USD. */
const BY_LOCALE: Record<string, string> = { tr: "TRY" };

export function defaultCurrencyForLocale(locale: string | null | undefined): string {
  const key = (locale ?? "").toLowerCase().split("-")[0];
  return BY_LOCALE[key] ?? "USD";
}

/** The locale in a site path such as `/tr/bagislar`, or "" off the public site. */
export function localeFromPath(pathname: string | null | undefined): string {
  const segment = (pathname ?? "").split("/")[1] ?? "";
  return /^[a-z]{2}(-[a-z]{2})?$/i.test(segment) ? segment.toLowerCase() : "";
}
