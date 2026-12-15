import test from "node:test";
import assert from "node:assert/strict";
import { ramadanRealign } from "../../lib/donations/ramadan-billing";
import { ramadanChargeAt, parseRamadanRule } from "../../lib/donations/ramadan-schedule";
import { parseRamadanSettings } from "../../lib/minbar/ramadan-settings-validation";

const rule = { kind: "ramadan", hijriYear: 1448, slot: "maghrib", lat: 41.0082, lng: 28.9784, days: [{ day: 1, amount: 50 }, { day: 2, amount: 50 }, { day: 27, amount: 300 }], projectIds: ["a"] };

test("moving 1 Ramadan moves a plan that has not been charged yet", () => {
  const r = ramadanRealign(rule, "2027-02-08", "2027-02-09", null, [], new Date("2027-01-01T00:00:00Z"));
  assert.ok(!r.done && r.nextBillingDate.toISOString().slice(0, 10) === "2027-02-09" && r.amount === 50);
});

test("a day already charged is never charged again when 1 Ramadan moves later", () => {
  const paidDay1 = ramadanChargeAt(parseRamadanRule(rule)!, "2027-02-08", 1);
  const r = ramadanRealign(rule, "2027-02-08", "2027-02-09", paidDay1, [], new Date(paidDay1.getTime() + 3_600_000));
  assert.ok(!r.done);
  if (r.done) return;
  assert.equal(r.nextBillingDate.toISOString().slice(0, 10), "2027-02-10", "day 2 on the new calendar, not day 1 again");
});

test("settings without the removed homepage-banner field read as off", () => {
  const s = parseRamadanSettings({ enabled: true, hijriYear: 1448, startDate: "2027-02-08", startConfirmed: false, amounts: [20], byCurrency: {}, projectIds: ["6aa2eb31817054fc3dd6b294"], doubleLast10: true });
  assert.equal(s.homeSection, false); assert.equal(s.campaignsBanner, false);
});

test("a stored homeBanner key from before its removal (2026-12-12) is dropped, not rejected", () => {
  const s = parseRamadanSettings({ enabled: true, hijriYear: 1448, startDate: "2027-02-08", startConfirmed: false, amounts: [20], byCurrency: {}, projectIds: ["6aa2eb31817054fc3dd6b294"], doubleLast10: true, homeBanner: true, homeSection: true, campaignsBanner: false });
  assert.equal((s as Record<string, unknown>).homeBanner, undefined);
  assert.equal(s.homeSection, true);
});

test("an unknown stored key (e.g. from a newer build, mid rolling-deploy or after a rollback) is dropped, not rejected", () => {
  const s = parseRamadanSettings({ enabled: true, hijriYear: 1448, startDate: "2027-02-08", startConfirmed: false, amounts: [20], byCurrency: {}, projectIds: ["6aa2eb31817054fc3dd6b294"], doubleLast10: true, someFutureField: "whatever" });
  assert.equal((s as Record<string, unknown>).someFutureField, undefined);
  assert.equal(s.projectsHeroEnabled, true, "missing key still defaults, same as any other newly added field");
});

test("the admin PUT body schema still rejects an unknown key (it's almost certainly a client bug, unlike a stored document)", async () => {
  const { ramadanSettingsSchema } = await import("../../lib/minbar/ramadan-settings-validation");
  const result = ramadanSettingsSchema.safeParse({ enabled: true, hijriYear: 1448, startDate: "2027-02-08", startConfirmed: false, amounts: [20], byCurrency: {}, projectIds: ["6aa2eb31817054fc3dd6b294"], doubleLast10: true, homeSection: false, campaignsBanner: false, projectsHeroEnabled: true, notAField: 1 });
  assert.equal(result.success, false);
});

test("homepage: section renders only behind its own switch, and the homepage banner toggle is gone", async () => {
  const fs = await import("node:fs");
  const page = fs.readFileSync("app/[locale]/page.tsx", "utf8");
  assert.doesNotMatch(page, /homeBanner/);
  assert.match(page, /showRamadanSection = Boolean\(ramadan\?\.enabled && ramadan\.homeSection\)/);
  assert.match(fs.readFileSync("components/minbar/home/HomePage.tsx", "utf8"), /<QuickDonateBar config=\{quick\.config\} projects=\{quick\.projects\} \/>\n\s*\{ramadanSection\}/);
});

test("campaigns page: hero banner renders only behind its own switch, and ships the ramadan namespace only when needed", async () => {
  const fs = await import("node:fs");
  const page = fs.readFileSync("app/[locale]/campaigns/page.tsx", "utf8");
  assert.match(page, /showRamadanBanner = Boolean\(ramadan\?\.enabled && ramadan\.campaignsBanner\)/);
  assert.match(page, /<RamadanHomeBanner/);
  const layout = fs.readFileSync("app/[locale]/campaigns/layout.tsx", "utf8");
  assert.match(layout, /needsRamadan = Boolean\(ramadan\?\.enabled && ramadan\.campaignsBanner\)/);
  assert.match(layout, /needsRamadan \? \[\.\.\.LEGACY_NAMESPACES, "ramadan"\] : LEGACY_NAMESPACES/);
});

test("projects (bagislar) page: hero banner renders behind its own campaignsBanner switch, not the homepage's", async () => {
  // Regression test for the 2026-12-12 fix: this page used to read `ramadan.homeBanner`
  // (copy-pasted from the homepage), so its own banner could never be turned on on its own.
  const fs = await import("node:fs");
  const page = fs.readFileSync("app/[locale]/bagislar/page.tsx", "utf8");
  assert.match(page, /showRamadanBanner = Boolean\(ramadan\?\.enabled && ramadan\.campaignsBanner\)/);
  assert.doesNotMatch(page, /ramadan\.homeBanner/);
  assert.match(page, /<RamadanHomeBanner/);
});

test("saveRamadanSettings omits projectsHeroEnabled from the stored document while it's at its default", async () => {
  // Regression test for the 2026-12-14 review finding: a build from before this
  // field existed reads the stored document with a `.strict()` schema (see the
  // two tests above). Writing the field unconditionally on every save would
  // make such a build fail to read ANY document saved after this field shipped
  // not only one where the admin actually touched the new switch. Until no
  // build without this field can still be serving, the field must be left out
  // of the stored document unless it diverges from its default.
  const fs = await import("node:fs");
  const service = fs.readFileSync("lib/minbar/ramadan-settings-service.ts", "utf8");
  assert.match(service, /projectsHeroEnabled === DEFAULT_RAMADAN_SETTINGS\.projectsHeroEnabled \? rest : settings/);
});

test("a donor may keep several Ramadan schedules and manages each one from the Ramadan section only", async () => {
  const fs = await import("node:fs");
  const route = fs.readFileSync("app/api/ramadan/plans/route.ts", "utf8");
  // A settled plan no longer blocks a new one; only an identical repeat moments ago does.
  assert.doesNotMatch(route, /RAMADAN_PLAN_ALREADY_ACTIVE/);
  assert.match(route, /RAMADAN_PLAN_EXISTS/);
  // A plan whose 1 USD proof never settled is still replaced, never a settled one.
  assert.match(route, /frequency: "RAMADAN", status: "ACTIVE", lastBillingDate: null \}, data: \{ status: "CANCELLED" \}/);
  const profile = fs.readFileSync("app/[locale]/profile/page.tsx", "utf8");
  // The recurring tab renders recurring plans only; Ramadan rows (with manage and PDF) live in their own section.
  assert.match(profile, /renderRamadan = \(u: UserProfile\) => renderSubscriptions\(u, "ramadan"\)/);
  assert.match(profile, /if \(scope === "ramadan"\) \{/);
  const afterRamadanBranch = profile.slice(profile.indexOf('if (scope === "ramadan") {'));
  assert.equal((afterRamadanBranch.match(/data-ramadan-schedules/g) ?? []).length, 1);
});
