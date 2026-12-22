import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { defaultCurrencyForLocale, localeFromPath } from "../../lib/minbar/locale-currency";

const converter = () => readFileSync("hooks/useCurrencyConverter.ts", "utf8");
const header = () => readFileSync("components/minbar/shell/Header.tsx", "utf8");

/**
 * A visitor reading the site in Turkish was quoted dollars. The currency
 * selector wrote "USD" into the cookie for a year on the first page load, so
 * the only way to lira was to find the switcher — which, on the Ramadan
 * schedule page, was the second most-clicked element on the page.
 *
 * The language now decides the opening currency, and a currency the visitor
 * picks themselves is never overwritten.
 */

test("Turkish opens in lira; Arabic, English and the rest in dollars", () => {
  assert.equal(defaultCurrencyForLocale("tr"), "TRY");
  assert.equal(defaultCurrencyForLocale("ar"), "USD");
  assert.equal(defaultCurrencyForLocale("en"), "USD");
  for (const locale of ["de", "fr", "es", "id", "hi", "da", "it"]) {
    assert.equal(defaultCurrencyForLocale(locale), "USD", `${locale} should open in dollars`);
  }
  // A region tag still resolves by its language.
  assert.equal(defaultCurrencyForLocale("tr-CY"), "TRY");
  // Nothing to go on is dollars, never a crash.
  assert.equal(defaultCurrencyForLocale(null), "USD");
  assert.equal(defaultCurrencyForLocale(""), "USD");
});

test("the locale is read from the path, and only when it is really a locale", () => {
  assert.equal(localeFromPath("/tr/bagislar"), "tr");
  assert.equal(localeFromPath("/ar/ramadan"), "ar");
  assert.equal(localeFromPath("/tr"), "tr");
  // The dashboard is not the public site and has no locale segment, so it
  // keeps the currency it is given rather than being switched to lira.
  assert.equal(localeFromPath("/dashboard/donations"), "");
  assert.equal(localeFromPath("/"), "");
  assert.equal(localeFromPath(null), "");
});

test("every price follows the language until the visitor chooses", () => {
  const src = converter();
  // This is the hook every price on the site reads. The currency selector is
  // mounted only in the dashboard topbar, so putting this there would have
  // left the public site on dollars — which is exactly what happened to my
  // first attempt.
  assert.match(src, /const chosen = readSelectedCurrency\(\);\s*if \(chosen !== "DEFAULT"\) return chosen;/);
  // Still "DEFAULT" before hydration, so the first client render matches the
  // server's and React does not have to recover.
  assert.match(src, /if \(!hydrated\) return "DEFAULT";/);
});

test("a currency the visitor chose is never overridden", () => {
  // The cookie's presence is the whole signal: choosing writes it, and the
  // branch above returns it untouched whatever language they then read in.
  assert.match(converter(), /if \(chosen !== "DEFAULT"\) return chosen;/);
  assert.match(readFileSync("components/minbar/shell/Header.tsx", "utf8"), /Cookies\.set\("currency", code, \{ expires: 365 \}\);/);
});

test("the header chip shows what the prices show", () => {
  const src = header();
  // Otherwise it read "USD" beside amounts printed in lira.
  assert.match(src, /setCurrency\(!saved \|\| saved === "DEFAULT" \? defaultCurrencyForLocale\(localeFromPath\(window\.location\.pathname\)\) : saved\);/);
  // And it re-reads on a language change, not only on mount.
  assert.match(src, /window\.removeEventListener\(CURRENCY_COOKIE_UPDATED_EVENT, sync\);\s*\}, \[pathname\]\);/);
});

test('the dashboard keeps "DEFAULT", which is not the same as USD there', () => {
  // On the dashboard "DEFAULT" means: show each row in the currency it was
  // stored in, rather than converting it. Resolving it to USD made donation
  // rows display converted dollars instead of the amounts actually taken.
  const src = converter();
  assert.match(src, /const locale = localeFromPath\(window\.location\.pathname\);\s*return locale \? defaultCurrencyForLocale\(locale\) : "DEFAULT";/);
  assert.equal(localeFromPath("/dashboard/donations"), "");
});

test("the no-cookie fallback follows the language instead of a flat USD", () => {
  // The proxy picks a currency from the visitor's country first; this runs
  // only when it could not. It used to write USD for everyone.
  const src = readFileSync("components/CurrencyFromUrlSync.tsx", "utf8");
  assert.match(src, /const fallback = defaultCurrencyForLocale\(localeFromPath\(pathname\)\);/);
  assert.doesNotMatch(src, /Cookies\.set\("currency", "USD", \{ expires: 365 \}\);/);
});
