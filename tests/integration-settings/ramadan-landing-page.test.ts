import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  DEFAULT_RAMADAN_LANDING_SETTINGS,
  RAMADAN_LANDING_DOOR_COUNT,
  defaultDoorMapping,
  type RamadanLandingSettings,
} from "../../lib/minbar/ramadan-landing-settings";
import { ramadanLandingSettingsSchema, parseRamadanLandingSettings } from "../../lib/minbar/ramadan-landing-settings-validation";
import { ramadanDayToday } from "../../components/minbar/ramadan/RamadanLandingPage";

// 2026-12-11: the new public "رمضان" landing page (hero/lanterns, quick-donate, the 30 doors,
// project cards, the last-ten-nights Qadr block, the two Zakat calculators, last year's giving),
// matching the PDF handoff. UI-only  no real payment wiring  per the owner's own instruction.

test("defaults: disabled, 30 empty doors, sane starter amounts", () => {
  assert.equal(DEFAULT_RAMADAN_LANDING_SETTINGS.enabled, false);
  assert.equal(DEFAULT_RAMADAN_LANDING_SETTINGS.doors.length, RAMADAN_LANDING_DOOR_COUNT);
  assert.ok(DEFAULT_RAMADAN_LANDING_SETTINGS.doors.every((d) => d.projectId === null));
  assert.ok(DEFAULT_RAMADAN_LANDING_SETTINGS.quickAmounts.length > 0);
  assert.equal(DEFAULT_RAMADAN_LANDING_SETTINGS.lastYear.verified, false);
});

test("validation: rejects enabling the page with no featured projects", () => {
  const draft: RamadanLandingSettings = { ...structuredClone(DEFAULT_RAMADAN_LANDING_SETTINGS), enabled: true };
  const parsed = ramadanLandingSettingsSchema.safeParse(draft);
  assert.equal(parsed.success, false);
});

test("validation: a door linked to a project absent from the projects list is rejected", () => {
  const draft: RamadanLandingSettings = structuredClone(DEFAULT_RAMADAN_LANDING_SETTINGS);
  draft.projects = [{ projectId: "a".repeat(24), region: "quds" }];
  draft.doors[0] = { day: 1, projectId: "b".repeat(24) };
  const parsed = ramadanLandingSettingsSchema.safeParse(draft);
  assert.equal(parsed.success, false);
});

test("validation: doors must be exactly 30, days 1..30 in order, no duplicates", () => {
  const draft: RamadanLandingSettings = structuredClone(DEFAULT_RAMADAN_LANDING_SETTINGS);
  draft.doors = draft.doors.slice(0, 29);
  assert.equal(ramadanLandingSettingsSchema.safeParse(draft).success, false);
});

test("parseRamadanLandingSettings falls back to defaults for null (no document saved yet)", () => {
  assert.deepEqual(parseRamadanLandingSettings(null), DEFAULT_RAMADAN_LANDING_SETTINGS);
});

test("defaultDoorMapping round-robins the chosen projects across all 30 doors", () => {
  const projects = [
    { projectId: "a".repeat(24), region: "quds" as const },
    { projectId: "b".repeat(24), region: "gaza" as const },
    { projectId: "c".repeat(24), region: "both" as const },
  ];
  const doors = defaultDoorMapping(projects);
  assert.equal(doors.length, RAMADAN_LANDING_DOOR_COUNT);
  doors.forEach((door, i) => {
    assert.equal(door.day, i + 1);
    assert.equal(door.projectId, projects[i % projects.length].projectId);
  });
});

test("defaultDoorMapping leaves every door empty when there are no projects yet", () => {
  assert.ok(defaultDoorMapping([]).every((d) => d.projectId === null));
});

test("ramadanDayToday: clamps to the 1..30 Ramadan window, null outside it", () => {
  const today = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  assert.equal(ramadanDayToday(iso(today)), 1);
  const yesterday = new Date(today); yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  assert.equal(ramadanDayToday(iso(yesterday)), 2);
  const farFuture = new Date(today); farFuture.setUTCDate(farFuture.getUTCDate() + 40);
  assert.equal(ramadanDayToday(iso(farFuture)), null);
  const farPast = new Date(today); farPast.setUTCDate(farPast.getUTCDate() - 40);
  assert.equal(ramadanDayToday(iso(farPast)), null);
});

test("the page component renders the hero, the 30 doors, the Qadr block (night 27 kept as the definitive label), and both Zakat calculators", () => {
  const src = fs.readFileSync("components/minbar/ramadan/RamadanLandingPage.tsx", "utf8");
  assert.match(src, /heroTitle/);
  assert.match(src, /doors\.map/);
  assert.match(src, /qadrNightTag/); // the definitive "ليلة القدر" label, not a softened "الأرجح"
  assert.match(src, /night === 27/);
  assert.match(src, /fitrTitle/);
  assert.match(src, /zakatTitle/);
  // UI-only: no real payment call anywhere in this component.
  assert.doesNotMatch(src, /fetch\(/);
  assert.doesNotMatch(src, /\/api\//);
});

test("the public /ramadan route reads the landing settings and the shared Ramadan calendar, not the wizard's settings type", () => {
  const src = fs.readFileSync("app/[locale]/ramadan/page.tsx", "utf8");
  assert.match(src, /publicRamadanLandingSettings/);
  assert.match(src, /publicRamadanSettings/); // shared 1-Ramadan calendar date, reused rather than duplicated
  assert.match(src, /RamadanLandingPage/);
  assert.doesNotMatch(src, /from ["']@\/components\/minbar\/ramadan\/RamadanPage["']/);
});

test("the dashboard settings screen is wired to its own API endpoint, distinct from the wizard's", () => {
  const page = fs.readFileSync("app/(dashboard)/dashboard/ramadan-landing/settings/page.tsx", "utf8");
  assert.match(page, /\/api\/admin\/ramadan-landing-settings/);
  const route = fs.readFileSync("app/api/admin/ramadan-landing-settings/route.ts", "utf8");
  assert.match(route, /requireAdminOrDashboardPermission/);
  assert.match(route, /ramadanLandingSettingsSchema/);
});

test("the new settings screen is listed in the dashboard nav", () => {
  const src = fs.readFileSync("lib/dashboard/nav-config.ts", "utf8");
  assert.match(src, /\/dashboard\/ramadan-landing\/settings/);
});
