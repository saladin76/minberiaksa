import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { RECURRING_PLAN_WHERE, donationFrequencyWhere, recurringDonationWhere, subscriptionFrequencyWhere } from "../../lib/dashboard/recurring-frequency-filter";
import { donationCadenceLabel } from "../../lib/dashboard/donation-cadence-label";

const read = (p: string) => readFileSync(p, "utf8");

test("\"recurring\" means the three recurring cadences and legacy plans, never a Ramadan schedule", () => {
  assert.deepEqual(RECURRING_PLAN_WHERE, { OR: [{ frequency: { in: ["DAILY", "FRIDAY", "MONTHLY"] } }, { frequency: { isSet: false } }, { frequency: null }] });
  assert.equal(JSON.stringify(RECURRING_PLAN_WHERE).includes("RAMADAN"), false);
  // No cadence asked: every recurring plan's charges. A cadence asked: that cadence, as before.
  assert.deepEqual(recurringDonationWhere(null), { subscription: { is: RECURRING_PLAN_WHERE } });
  for (const f of ["DAILY", "FRIDAY", "MONTHLY"] as const) assert.deepEqual(recurringDonationWhere(f), { subscription: { is: subscriptionFrequencyWhere(f) } });
  // The general filter is unchanged: the main donations dashboard still sees every donation, Ramadan included.
  assert.equal(donationFrequencyWhere(null), null);
});

test("every figure and list of the recurring dashboard uses the recurring-only filter", () => {
  const stats = read("app/api/admin/subscriptions/overview/stats/route.ts");
  assert.equal(stats.match(/\.\.\.recurringDonationWhere\(frequency\)/g)?.length, 5);
  assert.equal(stats.match(/\.\.\.donationFrequencyWhere\(frequency\)/g), null);
  assert.match(stats, /const globalSubPaidWhere = \{ subscriptionId: \{ not: null \}, \.\.\.recurringDonationWhere\(null\), \.\.\.PAID_CONTRIBUTING_FILTER \};/);
  assert.match(read("app/api/admin/subscriptions/overview/chart/route.ts"), /status: "PAID",\s*\.\.\.recurringDonationWhere\(frequency\),/);
  const days = read("lib/dashboard/day-of-month-filters.ts");
  assert.match(days, /paidAt: \{ not: null \},\s*\.\.\.recurringDonationWhere\(frequency\),/);
  // Under AND, so the category scope's own OR is not overwritten.
  assert.match(days, /subscriptionWhere\.AND = \[[^\]]*\], frequency \? subscriptionFrequencyWhere\(frequency\) : RECURRING_PLAN_WHERE\];|subscriptionWhere\.AND = \[\.\.\.\(Array\.isArray\(subscriptionWhere\.AND\)[\s\S]{0,120}frequency \? subscriptionFrequencyWhere\(frequency\) : RECURRING_PLAN_WHERE\];/);
  assert.equal(/Object\.assign\(subscriptionWhere/.test(days), false);
  const exported = read("app/api/admin/monthly/export/route.ts");
  assert.match(exported, /subscriptionId: \{ not: null \},\s*\.\.\.recurringDonationWhere\(frequency\),/);
  assert.match(exported, /frequency \? subscriptionFrequencyWhere\(frequency\) : RECURRING_PLAN_WHERE\];/);
});

test("the recurring payments table leaves Ramadan charges out; the general list keeps them and names them", () => {
  const route = read("app/api/donations/route.ts");
  assert.match(route, /const frequencyWhere = subscriptionOnly && dashboardReader \? recurringDonationWhere\(frequencyFilter\) : donationFrequencyWhere\(frequencyFilter\);/);
  assert.match(route, /where: \{ id: \{ in: pageSubscriptionIds \}, frequency: "RAMADAN" \}, select: \{ id: true \}/);
  assert.match(route, /ramadan: Boolean\(donation\.subscriptionId && ramadanPlanIds\.has\(donation\.subscriptionId\)\),/);
  // A Ramadan charge is labelled as such, whatever cadence the legacy `frequency` field reports for it.
  const ramadan = donationCadenceLabel({ type: "MONTHLY", frequency: "MONTHLY", ramadan: true });
  assert.notEqual(ramadan, donationCadenceLabel({ type: "MONTHLY", frequency: "MONTHLY" }));
  assert.equal(ramadan, donationCadenceLabel({ type: "MONTHLY", frequency: "DAILY", ramadan: true }));
  assert.equal(donationCadenceLabel({ type: "MONTHLY", frequency: "MONTHLY", ramadan: false }), donationCadenceLabel({ type: "MONTHLY", frequency: "MONTHLY" }));
  assert.match(read("app/(dashboard)/dashboard/page.tsx"), /\{d\.ramadan \? donationCadenceLabel\(d\) : d\.type === "MONTHLY"/);
});
