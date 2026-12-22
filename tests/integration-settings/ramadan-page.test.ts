import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p: string) => fs.readFileSync(p, "utf8");
// 2026-12-11: this wizard's page moved from the bare "/ramadan" slug (now the new "رمضان" landing
// page instead) to its own canonical "ramadan-schedule" route  see ramadan-schedule-route.test.ts
// for the route rename itself. Everything else this file pins (the wizard component, the header,
// the layout) is unaffected, since only the page's own address changed.
test("Ramadan page: hidden until switched on, every locale has its texts, the bank returns Ramadan plans to it", () => {
  const page = read("app/[locale]/ramadan-schedule/page.tsx");
  assert.match(page, /if \(!settings\.enabled && !admin\) notFound\(\);/);
  assert.match(page, /const robots = settings\.enabled \? undefined : \{ index: false, follow: false \};/);
  assert.match(page, /buildManagedPageMetadata\("ramadanSchedule"/);
  const ar = JSON.parse(read("i18n/messages/ar.json")).ramadan;
  for (const file of fs.readdirSync("i18n/messages").filter((f) => f.endsWith(".json"))) {
    const ns = JSON.parse(read(`i18n/messages/${file}`)).ramadan;
    assert.deepEqual(Object.keys(ns).sort(), Object.keys(ar).sort(), file);
  }
  const ui = read("components/minbar/ramadan/RamadanPage.tsx");
  for (const key of new Set([...ui.matchAll(/\bt\("([a-zA-Z0-9_]+)"/g)].map((m) => m[1]))) assert.ok(key in ar, `missing message ${key}`);
  assert.match(read("app/api/albaraka/3d/callback/route.ts"), /if \(v\?\.frequency === "RAMADAN"\)/);
});

test("a fresh visitor sees no pre-filled days or amounts (owner, 2026-12-11)", () => {
  const ui = read("components/minbar/ramadan/RamadanPage.tsx");
  // The very first donor-facing bug report: the page used to start on "all 30 days" selected,
  // so a visitor who had chosen nothing yet already saw a $2,000-style total as if it were theirs.
  assert.match(ui, /useState<Draft>\(\{ step: 1, plans: \[\]/);
  assert.doesNotMatch(ui, /useState<Draft>\(\{ step: 1, plans: \["all"\]/);
});

test("a donor with an already-confirmed plan is shown their own total, not the calendar's default", () => {
  const ui = read("components/minbar/ramadan/RamadanPage.tsx");
  assert.match(ui, /fetch\("\/api\/ramadan\/plans", \{ signal: controller\.signal, cache: "no-store" \}\)/);
  assert.match(ui, /existingPlan === undefined\) return null/);
  assert.match(ui, /t\("existingPlanBody", \{ total: money\(existingPlan\.total\), days: existingPlan\.daysCount \}\)/);
  const route = read("app/api/ramadan/plans/route.ts");
  assert.match(route, /export async function GET\(\)/);
  // Only a plan whose first (verification) charge has actually settled counts as "already
  // scheduled" here  the same signal recurring-readiness.ts and albaraka-settlement.ts use
  // everywhere else in this codebase for "has this subscription's first payment gone through".
  assert.match(route, /lastBillingDate: \{ not: null \}/);
});

test("the mobile hero shows the hadith too, and the verse has no hard-coded line break", () => {
  const ui = read("components/minbar/ramadan/RamadanPage.tsx");
  // Before the fix, "hadithRef" appeared once (the wide/desktop figure only); the mobile step-1
  // hero had the verse alone. Two usages of each means both screen sizes show both.
  assert.equal([...ui.matchAll(/hadithRef/g)].length, 2, "hadith missing from one of the two layouts");
  assert.equal([...ui.matchAll(/verseRef/g)].length, 2, "verse missing from one of the two layouts");
  // The wide/desktop hero keeps its own hard break (tuned for that width); only the mobile
  // one, which broke badly on phones, had to lose it and wrap on its own.
  assert.equal([...ui.matchAll(/الْقُرْآنُ<br \/>هُدًى/g)].length, 1, "exactly one hero (the wide one) should still force a line break");
});

test("amounts follow the visitor's chosen currency, like the rest of the site", () => {
  const ui = read("components/minbar/ramadan/RamadanPage.tsx");
  // Before the fix, `money()` hand-formatted the raw USD number with a hard-coded "$" and never
  // re-priced for the visitor's selected currency (owner, 2026-12-11: "even when the currency
  // changes, it doesn't change").
  assert.match(ui, /import \{ useMinbarMoney \} from "@\/hooks\/useMinbarMoney";/);
  // `money` is still the hook's converting formatter. The page now also takes
  // `formatLocal`, `code` and `rate` from it, to show an admin's per-currency
  // daily amounts exactly as entered  see ramadan-schedule-clarity.test.ts.
  assert.match(ui, /const \{ format: money[^}]*\} = useMinbarMoney\(\);/);
  assert.doesNotMatch(ui, /"\$" \+ new Intl\.NumberFormat/, "money() must not hand-roll a USD-only format again");
});

test("the header's Ramadan link only shows while the dashboard has the page switched on", () => {
  const header = read("components/minbar/shell/Header.tsx");
  assert.match(header, /ramadanEnabled\s*=\s*false/);
  assert.match(header, /\{ramadanEnabled \? \(/);
  const layout = read("app/[locale]/layout.tsx");
  // 2026-12-11 incident: this used to call publicRamadanSettings() raw, uncached, on every
  // page sitewide  see lib/minbar/ramadan-settings-service.ts. Now it goes through the
  // cached ramadanNavEnabled() wrapper instead, same pattern as listCategories().
  assert.match(layout, /ramadanNavEnabled\(\)/);
  assert.match(layout, /ramadanEnabled=\{ramadanEnabled\}/);
});
