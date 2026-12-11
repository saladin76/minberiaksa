import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p: string) => fs.readFileSync(p, "utf8");

// Owner, 2026-12-11: "the stats page should be more professional  per day how much is scheduled
// and how much has actually arrived, and the projects too." Pins the plumbing that makes the real
// (not just expected) figures available, and that the dashboard actually renders both.

test("the stats route reads what each charge actually collected (date + project split), not only the plan's own target", () => {
  const route = read("app/api/admin/ramadan-stats/route.ts");
  assert.match(route, /createdAt: true, items: \{ select: \{ campaignId: true, amountUSD: true \} \}/);
  assert.match(route, /readRamadanSettings\(\)/);
  assert.match(route, /ramadanStats\(plans, donations, settings\.startDate\)/);
});

test("ramadanStats exposes collectedPerDay and collectedByProject alongside the existing scheduled figures", () => {
  const lib = read("lib/minbar/ramadan-stats.ts");
  assert.match(lib, /collectedPerDay: number\[\]/);
  assert.match(lib, /collectedByProject: \{ id: string; total: number \}\[\]/);
  // The $1 card check must never read as a day's or a project's actual donation.
  assert.match(lib, /const realCharges = paid\.filter\(\(d\) => d\.billingReason !== null\);/);
});

test("the dashboard shows scheduled vs. collected side by side, per day and per project", () => {
  const ui = read("app/(dashboard)/dashboard/ramadan/settings/RamadanResults.tsx");
  assert.match(ui, /s\.collectedPerDay\[i\]/, "per-day chart must plot the real figure too");
  assert.match(ui, /\{money\(p\.collected\)\} \/ \{money\(p\.total\)\}/, "project rows must show collected alongside expected");
});
