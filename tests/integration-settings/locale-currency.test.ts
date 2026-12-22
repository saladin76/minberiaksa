import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CURRENCY_CHOICE_COOKIE, currencyForLocale, localeFromPath, resolveCurrency } from "../../lib/minbar/locale-currency";

const read = (path: string) => readFileSync(path, "utf8");

/**
 * The rule the owner set on 2026-12-22: Turkish is quoted in lira and switching
 * to Turkish moves the quote at once; every other language keeps the currency
 * the visitor's country gave it; a country the site has no currency for falls
 * to dollars; and a currency the visitor picked themselves survives all of it.
 *
 * Turkish is the only language that overrides the country, deliberately: in
 * Turkey there are many who read the Arabic pages and give in lira, and a rule
 * of "the language decides" would have moved them to dollars.
 */

test("Turkish is quoted in lira even where the country said otherwise", () => {
  assert.equal(resolveCurrency({ pathname: "/tr/bagislar", chosen: "EUR", picked: false }), "TRY");
  assert.equal(resolveCurrency({ pathname: "/tr", chosen: null, picked: false }), "TRY");
});

test("every other language keeps what the country gave it", () => {
  // proxy.ts writes this cookie from the edge headers before the page renders.
  assert.equal(resolveCurrency({ pathname: "/ar/ramadan", chosen: "TRY", picked: false }), "TRY", "an Arabic reader in Turkey keeps lira");
  assert.equal(resolveCurrency({ pathname: "/en/bagislar", chosen: "GBP", picked: false }), "GBP");
  assert.equal(resolveCurrency({ pathname: "/de/bagislar", chosen: "EUR", picked: false }), "EUR");
});

test("no country, or a currency the site does not offer, means dollars", () => {
  assert.equal(resolveCurrency({ pathname: "/ar/bagislar", chosen: null, picked: false }), "USD");
  assert.equal(resolveCurrency({ pathname: "/en/bagislar", chosen: "DEFAULT", picked: false }), "USD");
  assert.equal(resolveCurrency({ pathname: "/fr/bagislar", chosen: "", picked: false }), "USD");
});

test("a currency the visitor picked outlasts any language, Turkish included", () => {
  assert.equal(resolveCurrency({ pathname: "/tr/bagislar", chosen: "USD", picked: true }), "USD");
  assert.equal(resolveCurrency({ pathname: "/ar/bagislar", chosen: "SAR", picked: true }), "SAR");
  // "Picked" with nothing saved is not a choice; the rule carries on.
  assert.equal(resolveCurrency({ pathname: "/tr/bagislar", chosen: "DEFAULT", picked: true }), "TRY");
});

test("the dashboard keeps DEFAULT, which there is not a synonym for USD", () => {
  // There it means: show each row in the currency it was taken in, rather than
  // converting it. Resolving it to USD made donation rows show converted
  // dollars instead of the amounts actually taken.
  assert.equal(resolveCurrency({ pathname: "/dashboard/donations", chosen: "DEFAULT", picked: false }), "");
  assert.equal(resolveCurrency({ pathname: "/dashboard/donations", chosen: null, picked: false }), "");
  // An admin who picks one there still gets it.
  assert.equal(resolveCurrency({ pathname: "/dashboard/donations", chosen: "TRY", picked: false }), "TRY");
});

test("only a real locale segment counts as the public site", () => {
  assert.equal(localeFromPath("/tr/bagislar"), "tr");
  assert.equal(localeFromPath("/dashboard/donations"), "");
  assert.equal(localeFromPath("/"), "");
  assert.equal(localeFromPath(null), "");
  assert.equal(currencyForLocale("tr-CY"), "TRY");
  assert.equal(currencyForLocale("ar"), "", "Arabic names no currency of its own: the country decides");
});

test("the rule is wired where the prices, the chip and the choice all read it", () => {
  const converter = read("hooks/useCurrencyConverter.ts");
  // This hook is what every price goes through. The currency selector is
  // mounted only in the dashboard topbar, so putting the rule there left the
  // public site untouched — which is what my first attempt did.
  assert.match(converter, /return resolveCurrency\(\{\s*pathname: window\.location\.pathname,\s*chosen: readSelectedCurrency\(\),\s*picked: Boolean\(Cookies\.get\(CURRENCY_CHOICE_COOKIE\)\),\s*\}\) \|\| "DEFAULT";/);
  assert.match(converter, /if \(!hydrated\) return "DEFAULT";/, "the first client render must still match the server's");

  const header = read("components/minbar/shell/Header.tsx");
  assert.match(header, /setCurrency\(resolveCurrency\(\{ pathname: window\.location\.pathname, chosen: saved, picked: Boolean\(Cookies\.get\(CURRENCY_CHOICE_COOKIE\)\) \}\) \|\| "USD"\);/);
  // Picking one records that it was theirs, or the Turkish rule would take it
  // back at the next language change.
  assert.match(header, /Cookies\.set\(CURRENCY_CHOICE_COOKIE, "1", \{ expires: 365 \}\);/);

  // The assistant setting a currency is the visitor asking for it by name.
  const concierge = read("components/minbar/concierge/ConciergeBlocks.tsx");
  assert.match(concierge, /Cookies\.set\(CURRENCY_CHOICE_COOKIE, "1", \{ expires: 365 \}\);/);

  const urlSync = read("components/CurrencyFromUrlSync.tsx");
  // A `?currency=` link is usually built from the cookie by the site itself,
  // not picked by anyone. Recording it as a choice let one ordinary click
  // pin a Turkish reader to their country's currency for a year.
  assert.doesNotMatch(urlSync, /CURRENCY_CHOICE_COOKIE/, "a generated link must not count as the visitor's choice");
  assert.doesNotMatch(urlSync, /Cookies\.set\("currency", "USD", \{ expires: 365 \}\);/, "the flat USD fallback is gone");
  assert.equal(CURRENCY_CHOICE_COOKIE, "mia_ccy_choice");
});
