import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CURRENCY_AUTO_COOKIE, defaultCurrencyForLocale, localeFromPath } from "../../lib/minbar/locale-currency";

const selector = () => readFileSync("components/CurrencySelector.tsx", "utf8");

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

test("the first visit takes the language's currency instead of hardcoded USD", () => {
  const src = selector();
  assert.match(src, /const fromLocale = defaultCurrencyForLocale\(localeFromPath\(window\.location\.pathname\)\);/);
  assert.match(src, /Cookies\.set\(cookieName, fromLocale, \{ expires: 365 \}\);/);
  // The old line is what quoted every Turkish reader in dollars.
  assert.doesNotMatch(src, /if \(!saved \|\| saved === DEFAULT_CURRENCY_CODE\) \{\s*Cookies\.set\(cookieName, "USD"/);
});

test("a currency the visitor picks is theirs, and the language stops revising it", () => {
  const src = selector();
  // Choosing drops the marker...
  assert.match(src, /Cookies\.remove\(CURRENCY_AUTO_COOKIE\);/);
  // ...and the language-change effect does nothing without it.
  assert.match(src, /if \(!Cookies\.get\(CURRENCY_AUTO_COOKIE\)\) return;/);
  assert.equal(CURRENCY_AUTO_COOKIE, "mia_ccy_auto");
});

test("switching language moves an un-chosen currency, and tells the page", () => {
  const src = selector();
  assert.match(src, /const wanted = defaultCurrencyForLocale\(localeFromPath\(pathname\)\);/);
  // No write when it already matches, so this cannot loop.
  assert.match(src, /if \(Cookies\.get\(cookieName\) === wanted\) return;/);
  // Prices read the cookie through this event; without it the page would keep
  // showing the old currency until a reload.
  assert.match(src, /window\.dispatchEvent\(new CustomEvent\(CURRENCY_COOKIE_UPDATED_EVENT, \{ detail: \{ code: wanted \} \}\)\)/);
  // The dashboard has its own currency and is left alone.
  assert.match(src, /if \(showDefaultCurrencyOption\) return;\s*if \(!Cookies\.get\(CURRENCY_AUTO_COOKIE\)\) return;/);
});
