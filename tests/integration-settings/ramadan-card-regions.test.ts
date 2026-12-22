import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parseRamadanLandingSettings } from "../../lib/minbar/ramadan-landing-settings-validation";

const read = (path: string) => readFileSync(path, "utf8");
const page = () => read("components/minbar/ramadan/RamadanLandingPage.tsx");
const locales = readdirSync("i18n/messages").filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));

const stored = {
  enabled: true,
  doors: Array.from({ length: 30 }, (_, i) => ({ day: i + 1, projectId: null })),
  quickAmounts: [100, 200],
  zakatFitrPerPerson: 10,
  lastYear: { meals: 0, baskets: 0, zakatFamilies: 0, fitrBeneficiaries: 0, verified: false },
};
const link = (projectId: string, region: "quds" | "gaza" | "both", group?: string) => ({ projectId, region, ...(group ? { group } : {}) });

/**
 * The card in the owner's reference: one offer, a Jerusalem / Gaza / both
 * selector, and the badge, price and button following the region chosen. Each
 * region is its own project with its own price, so the team builds a card by
 * giving several projects the same card name.
 */

test("links already saved carry no card name and still parse", () => {
  // The schema is strict and the stored links have no such key: a required
  // field would have stopped the settings parsing and taken the page down.
  const parsed = parseRamadanLandingSettings({ ...stored, projects: [link("6aa2eb31817054fc3dd6b294", "gaza")] });
  assert.equal(parsed.projects[0]!.group, undefined);
});

test("a card name is trimmed, and one card cannot offer a region twice", () => {
  const parsed = parseRamadanLandingSettings({
    ...stored,
    projects: [link("6aa2eb31817054fc3dd6b294", "gaza", "  السلة الرمضانية  "), link("6aa2eb2d817054fc3dd6b291", "quds", "السلة الرمضانية")],
  });
  assert.equal(parsed.projects[0]!.group, "السلة الرمضانية");
  // Two Gaza segments on one card: the second would be unreachable.
  assert.throws(() => parseRamadanLandingSettings({
    ...stored,
    projects: [link("6aa2eb31817054fc3dd6b294", "gaza", "السلة"), link("6aa2eb2d817054fc3dd6b291", "gaza", "السلة")],
  }));
  // The same region under two different card names is fine.
  assert.doesNotThrow(() => parseRamadanLandingSettings({
    ...stored,
    projects: [link("6aa2eb31817054fc3dd6b294", "gaza", "السلة"), link("6aa2eb2d817054fc3dd6b291", "gaza", "الإفطار")],
  }));
});

test("projects sharing a card name become one card, the rest keep their own", () => {
  const src = page();
  assert.match(src, /const group = \(project\.group \|\| ""\)\.trim\(\);/);
  assert.match(src, /if \(!group\) \{ cards\.push\(\[project\]\); continue; \}/);
  // The card is pushed when its name is first seen, so the grid reads in the
  // order the team linked them rather than in map order.
  assert.match(src, /const created = \[project\];\s*byGroup\.set\(group, created\);\s*cards\.push\(created\);/);
});

test("the region filter narrows a card instead of hiding half of it", () => {
  const src = page();
  // Under "Gaza", a card keeps only its Gaza segments: the selector must never
  // offer a region the reader has just filtered away.
  assert.match(src, /\.map\(\(variants\) => variants\.filter\(\(p\) => filter === "all" \|\| p\.region === filter \|\| p\.region === "both"\)\)/);
  assert.match(src, /\.filter\(\(variants\) => variants\.length > 0\)/);
});

test("the badge, the price and the button all follow the region chosen", () => {
  const src = page();
  // Each region is its own project, so choosing one changes what is given to.
  assert.match(src, /const project = variants\.find\(\(variant\) => variant\.id === chosen\) \?\? variants\[0\]!;/);
  assert.match(src, /onDonate\(project\)/);
  assert.match(src, /onAdd\(project\)/);
  assert.match(src, /t\(project\.region === "both" \? "donateBoth" : project\.region === "gaza" \? "donateGaza" : "donateQuds"\)/);
  // One segment per region, and no selector at all on a single-region card.
  assert.match(src, /\{variants\.length > 1 \? \(/);
});

test("the price is the campaign's own, never one the card invents", () => {
  const src = page();
  assert.match(src, /const local = project\.suggestedAmountsByCurrency\?\.\[code\];/);
  assert.match(src, /if \(local\?\.length && rate && rate > 0\) return formatLocal\(local\[0\]!\);/);
  assert.match(src, /const usd = project\.defaultDonationAmountUSD \?\? project\.suggestedAmounts\?\.\[0\];/);
  assert.match(src, /return usd \? format\(usd\) : "";/);
  // Nothing set means no price shown, rather than a zero or a guess.
  assert.match(src, /\{price \? <span[^>]*>\{price\}<\/span> : <span \/>\}/);
});

test("every language has the words the card needs", () => {
  for (const locale of locales) {
    const landing = (JSON.parse(read(`i18n/messages/${locale}.json`)) as Record<string, Record<string, string>>).ramadanLanding;
    if (!landing?.regionBoth) continue;
    for (const key of ["chooseRegion", "donateQuds", "donateGaza", "donateBoth"]) {
      assert.ok(landing[key], `${locale}: ramadanLanding.${key} is missing`);
    }
  }
});

test("the team sets the card name where they set the region", () => {
  const settings = read("app/(dashboard)/dashboard/ramadan-landing/settings/page.tsx");
  assert.match(settings, /onChange=\{\(event\) => setGroup\(link\.projectId, event\.target\.value\)\}/);
  // Typed freely: trimming a controlled input on every keystroke ate the space
  // as it was typed, so a name of more than one word could not be written.
  assert.match(settings, /\{ \.\.\.p, group \} : p\)\) \} : previous\)\);/);
  assert.doesNotMatch(settings, /group: group\.trim\(\) \}/);
  // Tidied once, on the way out. Cleared means no key at all, which is what a
  // project with a card of its own has always looked like.
  assert.match(settings, /const group = \(link\.group \?\? ""\)\.trim\(\);/);
  assert.match(settings, /key !== "group"/);
});
