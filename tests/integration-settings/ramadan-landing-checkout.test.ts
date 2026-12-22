import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseRamadanLandingSettings } from "../../lib/minbar/ramadan-landing-settings-validation";

const read = (path: string) => readFileSync(path, "utf8");
const page = () => read("components/minbar/ramadan/RamadanLandingPage.tsx");
const locales = readdirSync("i18n/messages").filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));

/**
 * `/ramadan` was built as an interface first, by the owner's own instruction of
 * 2026-12-11 ("ابني الواجهة بس الأول، من غير دفع فعلي"), with `showNote` left as
 * the seam to the real checkout. Every giving action on it  the quick-donate
 * widget, a door, a project card, the last ten nights, both Zakat blocks
 * showed a note that said no money had been taken, and none had. This is that
 * seam wired up, so the page can take what it is asking for.
 */

test("no giving action on the page is a note any more", () => {
  const src = page();
  for (const key of ["quickDonateNote", "projectDonateNote", "doorNote", "qadrNote", "fitrNote", "zakatNote"]) {
    assert.doesNotMatch(src, new RegExp(`showNote\\(t\\("${key}"`), `${key} still only shows a note instead of giving`);
  }
});

test("a basket row carries the campaign's slug, never its id", () => {
  // Checkout resolves a row with `bySlug.get(item.projectId)`; an id lands the
  // row in `unmatched`, so the donor's money would not reach the campaign.
  assert.match(read("lib/minbar/checkout.ts"), /const campaignId = item\.projectId \? bySlug\.get\(item\.projectId\)/);
  const src = page();
  assert.match(src, /slug: string;/);
  assert.match(src, /giveToCart\(\{ projectId: target\.slug, title: target\.title \}/);
  assert.match(src, /giveToCart\(\{ projectId: project\.slug, title: project\.title \}/);
  assert.doesNotMatch(src, /projectId: project\.id\b/);
  assert.match(read("app/[locale]/ramadan/page.tsx"), /slug: p\.slug/);
});

test("the amount added is the campaign's own, never one the page invents", () => {
  const src = page();
  // An admin's per-currency amount first, then the default, then the first
  // suggested one; with none of them the card opens the campaign's page.
  assert.match(src, /const local = project\.suggestedAmountsByCurrency\?\.\[code\];/);
  assert.match(src, /project\.defaultDonationAmountUSD \?\? project\.suggestedAmounts\?\.\[0\]/);
  assert.match(src, /if \(!given \|\| !giveToCart\([^)]*\)\) goToProject\(project\);/);
});

test("a row is only sent when there is something to give, and above the floor", () => {
  const src = page();
  assert.match(src, /if \(!\(given\.usd > 0\) \|\| tooSmall\(given\.usd, given\.local\)\) return false;/);
  // The local figure travels with the row, so 1 TL stays 1 TL at checkout.
  assert.match(src, /\.\.\.\(given\.local \? \{ local: given\.local \} : \{\}\)/);
  assert.match(src, /currency: "USD"/);
});

test("both actions the owner asked for: give now, or keep collecting", () => {
  const src = page();
  assert.match(src, /onDonate: \(project: RamadanLandingProject\) => void; onAdd: \(project: RamadanLandingProject\) => void; addedId: string;/);
  assert.match(src, /\{added \? tc\("addedToCart"\) : tc\("addToCart"\)\}/);
  assert.match(src, /onAdd\(project\)/);
  // "Donate now" opens the campaign's own page, where the real donate card
  // offers amounts, shares and frequencies.
  assert.match(src, /router\.push\(miaPath\("projectDetail", locale, project\.slug\)\)/);
});

test("the last ten nights and both Zakat blocks go to the pages that take them", () => {
  const src = page();
  assert.match(src, /router\.push\(miaPath\("ramadanSchedule", locale\)\)/);
  assert.equal((src.match(/router\.push\(miaPath\("zakat", locale\)\)/g) || []).length, 2);
});

test("per-currency amounts reach the page, and old saved settings still parse", () => {
  assert.match(read("app/[locale]/ramadan/page.tsx"), /quickAmountsByCurrency=\{landing\.quickAmountsByCurrency\}/);
  assert.match(read("app/[locale]/ramadan/page.tsx"), /zakatFitrByCurrency=\{landing\.zakatFitrByCurrency\}/);
  // The settings already stored carry neither key and the schema is strict:
  // without a default the live page would stop rendering on deploy.
  const stored = {
    enabled: true,
    projects: [{ projectId: "6aa2eb31817054fc3dd6b294", region: "gaza" as const }],
    doors: Array.from({ length: 30 }, (_, i) => ({ day: i + 1, projectId: null })),
    quickAmounts: [100, 200, 300],
    zakatFitrPerPerson: 10,
    lastYear: { meals: 0, baskets: 0, zakatFamilies: 0, fitrBeneficiaries: 0, verified: false },
  };
  const parsed = parseRamadanLandingSettings(stored);
  assert.deepEqual(parsed.quickAmountsByCurrency, {});
  assert.deepEqual(parsed.zakatFitrByCurrency, {});
  const set = parseRamadanLandingSettings({ ...stored, quickAmountsByCurrency: { TRY: [500, 1000] }, zakatFitrByCurrency: { TRY: 500 } });
  assert.deepEqual(set.quickAmountsByCurrency, { TRY: [500, 1000] });
  assert.equal(set.zakatFitrByCurrency.TRY, 500);
  assert.throws(() => parseRamadanLandingSettings({ ...stored, zakatFitrByCurrency: { XYZ: 5 } }));
});

test("the Zakat field takes the visitor's own currency, and says so in every language", () => {
  const src = page();
  // A typed figure is local, as everywhere else on the site. Read as dollars
  // on a lira page, 10,000 lira of savings was answered with 12,869 lira due.
  assert.match(src, /const zakatGiven = fromLocal\(Math\.max\(0, Number\(zakatAmount\) \|\| 0\) \* 0\.025\);/);
  assert.match(src, /\{zakatDueLabel\}/);
  for (const locale of locales) {
    const landing = (JSON.parse(read(`i18n/messages/${locale}.json`)) as Record<string, Record<string, string>>).ramadanLanding;
    if (!landing?.zakatAmountLabel) continue;
    assert.doesNotMatch(landing.zakatAmountLabel, /USD|\$|دولار/i, `${locale}: the Zakat field still names a currency`);
  }
});

test("a rejected amount gives the donor a reason that exists in every language", () => {
  const src = page();
  // The minimum message the donate card and the Zakat page already use, rather
  // than a key no locale carries, which would have left a donor stuck with no
  // explanation for a button that did nothing.
  assert.match(src, /showNote\(tGive\("minAmount", \{ amount: minLabel \}\)\)/);
  assert.match(src, /tGive = useTranslations\("CardGive"\)/);
  for (const locale of locales) {
    const give = (JSON.parse(read(`i18n/messages/${locale}.json`)) as Record<string, Record<string, string>>).CardGive;
    assert.ok(give?.minAmount, `${locale}: CardGive.minAmount is missing`);
    assert.match(give.minAmount, /\{amount\}/, `${locale}: CardGive.minAmount lost its placeholder`);
  }
});

test("switching currency keeps an amount selected instead of emptying it", () => {
  const src = page();
  // Chip keys are per currency, so a key chosen under the old one matched
  // nothing after the switch: the amount fell to zero and the donate button
  // went dead with no sign why.
  assert.match(src, /const activeQuickKey = quickChips\.some\(\(chip\) => chip\.key === quickKey\)/);
  assert.doesNotMatch(src, /const activeQuickKey = quickKey \|\| quickChips\[1\]/);
});
