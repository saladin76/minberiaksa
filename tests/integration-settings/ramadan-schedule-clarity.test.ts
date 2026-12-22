import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");
const messages = (locale: string) => JSON.parse(read(`i18n/messages/${locale}.json`)) as Record<string, Record<string, string>>;
const locales = readdirSync("i18n/messages").filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));

/**
 * Three things the Ramadan schedule page told a donor, each of which cost it
 * trust at the moment it was asking for a card. Over seven days 118 people
 * opened it and one finished a schedule.
 *
 *  1. The daily amounts were the USD list run through the day's rate, so a
 *     Turkish donor was offered 1,030 / 2,574 / 3,861 / 5,148 / 10,295 /
 *     15,443 lira a day. The settings have carried a `byCurrency` field all
 *     along, the dashboard saved it and the schema validated it, but this page
 *     never received it.
 *  2. The custom-amount field said "(USD)" in all nineteen languages, beside
 *     amounts printed in lira.
 *  3. The summary showed 30 days and a daily amount, then a total a third
 *     larger, because the last ten nights are doubled by default and nothing
 *     said so. 30 x 50 = 2,000 reads as a broken page.
 */

test("per-currency daily amounts reach the page", () => {
  const page = read("app/[locale]/ramadan-schedule/page.tsx");
  assert.match(page, /settings=\{\{[^}]*byCurrency: settings\.byCurrency/);
  const src = read("components/minbar/ramadan/RamadanPage.tsx");
  assert.match(src, /type Settings = \{[^}]*byCurrency: Record<string, number\[\]>/);
});

test("an admin's per-currency amount is shown as entered and still charged in USD", () => {
  const src = read("components/minbar/ramadan/RamadanPage.tsx");
  // Shown exactly as the admin typed it (formatLocal, never the converter)...
  assert.match(src, /const local = settings\.byCurrency\?\.\[currencyCode\];/);
  assert.match(src, /local\.map\(\(value\) => \(\{ usd: value \/ rate, label: formatLocal\(value\) \}\)\)/);
  // ...and with no amounts for that currency, the old converted list.
  assert.match(src, /settings\.amounts\.map\(\(value\) => \(\{ usd: value, label: money\(value\) \}\)\)/);
  // The chip still carries USD, so nothing downstream changes.
  assert.match(src, /set\(\{ amount: c\.usd, customAmount: "" \}\)/);
  // Guard the rate: dividing by a missing or zero rate would send Infinity to
  // the card.
  assert.match(src, /if \(local\?\.length && rate && rate > 0\)/);
});

test("the opening amount lands on a chip, and stops moving once the reader chooses", () => {
  const src = read("components/minbar/ramadan/RamadanPage.tsx");
  assert.match(src, /const opening = amountChips\[1\] \?\? amountChips\[0\];/);
  // Every way of arriving at an amount of the reader's own marks it: the two
  // chip rows, the two custom inputs, and a draft restored after sign-in.
  assert.equal((src.match(/setAmountTouched\(true\)/g) || []).length, 5);
  // A ref, not state: the restore effect and this one run after the same
  // commit, so reading the render's own value would still see false and
  // overwrite the amount the donor had chosen before signing in.
  assert.match(src, /const amountTouched = useRef\(false\);/);
  assert.match(src, /if \(amountTouched\.current \|\| !amountChips\.length\) return;/);
});

test("the summary explains a doubled total instead of leaving it to look wrong", () => {
  const src = read("components/minbar/ramadan/RamadanPage.tsx");
  assert.match(src, /const doubledDays = sorted\.filter\(\(n\) => n >= 21 && draft\.overrides\[n\] == null\)\.length;/);
  // Only when the doubling is actually in force, both as a setting and as the
  // reader left it.
  assert.match(src, /draft\.doubleLast10 && settings\.doubleLast10 && doubledDays > 0/);
  assert.match(src, /t\(plainDays > 0 \? "rDoubleNote" : "rDoubleNoteAll"/);
});

test("every locale has the note, and none of them names a currency in the amount field", () => {
  assert.ok(locales.length >= 19, `expected the full set of locales, found ${locales.length}`);
  for (const locale of locales) {
    const ramadan = messages(locale).ramadan;
    if (!ramadan?.doubleTitle) continue;
    for (const key of ["rDoubleNote", "rDoubleNoteAll"]) {
      assert.ok(ramadan[key], `${locale}: ramadan.${key} is missing`);
    }
    assert.match(ramadan.rDoubleNote, /\{plain\}[\s\S]*\{daily\}[\s\S]*\{doubled\}[\s\S]*\{doubledAmount\}/, `${locale}: rDoubleNote lost a placeholder`);
    assert.match(ramadan.rDoubleNoteAll, /\{doubled\}[\s\S]*\{doubledAmount\}/, `${locale}: rDoubleNoteAll lost a placeholder`);
    // The figure beside the field already carries the currency; naming one in
    // the label is how a lira page came to say "dollar".
    assert.doesNotMatch(ramadan.otherAmount || "", /USD|\$|دولار|doları/i, `${locale}: ramadan.otherAmount names a currency`);
  }
});

test("a typed amount is the visitor's own currency, not dollars", () => {
  const src = read("components/minbar/ramadan/RamadanPage.tsx");
  // Read as dollars while the chips showed lira, someone typing 1000 meant
  // 1,000 lira and would have been charged 1,000 dollars  51x.
  assert.match(src, /const perDay = Math\.max\(0, draft\.customAmount \? fromLocal\(Number\(draft\.customAmount\)\)\.usd : draft\.amount\);/);
  assert.doesNotMatch(src, /Number\(draft\.customAmount\) \|\| draft\.amount/);
  // The box says which currency it takes, instead of the label naming one.
  assert.equal((src.match(/\{currencySymbol\}<\/span><input type="number"/g) || []).length, 2);
});

test("the doubling is explained on both summaries, not just the wide one", () => {
  const src = read("components/minbar/ramadan/RamadanPage.tsx");
  // The page draws the total twice, once for each layout; the narrow one was
  // left showing a total a third larger than days x daily with no reason.
  assert.equal((src.match(/t\("totalLabel"\)/g) || []).length, 2);
  assert.equal((src.match(/\{doubleNote\}<\/span> : null\}/g) || []).length, 2);
});

test("coming back from sign-in keeps the amount the donor chose", () => {
  const src = read("components/minbar/ramadan/RamadanPage.tsx");
  // The draft saved before sign-in carries the donor's own amount. Restored
  // with amountTouched still false, the opening effect treated it as untouched
  // and put the second chip back: someone who chose 500 signed in and returned
  // to 50.
  assert.match(src, /setDraft\(\(d\) => \(\{ \.\.\.d, \.\.\.JSON\.parse\(saved\) \}\)\); setAmountTouched\(true\);/);
});

test("a day given its own amount is counted at neither rate", () => {
  const src = read("components/minbar/ramadan/RamadanPage.tsx");
  // It is at neither the daily rate nor twice it, so counting it among the
  // plain days made the note contradict the total it was there to explain.
  assert.match(src, /const plainDays = sorted\.filter\(\(n\) => n < 21 && draft\.overrides\[n\] == null\)\.length;/);
  assert.doesNotMatch(src, /const plainDays = sorted\.length - doubledDays;/);
  // And with any such day the note steps aside: the calendar shows those.
  assert.match(src, /const doubleNote = atOwnAmount === 0 &&/);
});
