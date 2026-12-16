import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("the home card shows this month's new recurring subscriptions instead of the pending count", () => {
  const cards = fs.readFileSync("components/dashboard/HomeDonationSummary.tsx", "utf8");
  assert.match(cards, /اشتراكات دورية جديدة \(هذا الشهر\)/);
  assert.doesNotMatch(cards, /scoped\.pendingCount/);
  const page = fs.readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8");
  assert.match(page, /\/api\/admin\/dashboard-new-recurring/);
  assert.match(page, /newRecurring=\{newRecurring\}/);
});

test("new subscriptions count only settled first charges in the Istanbul month", () => {
  const route = fs.readFileSync("app/api/admin/dashboard-new-recurring/route.ts", "utf8");
  assert.match(route, /subscription\.findMany\(\{ where: \{ createdAt: \{ gte: monthStart/);
  assert.match(route, /status: "PAID", paidAt: \{ not: null \}/);
  assert.match(route, /orderBy: \{ paidAt: "asc" \}/);
  assert.match(route, /amountUSD/);
  assert.match(route, /requireAdminOrDashboardPermission\(session, "revenue"\)/);
});

test("the donation-type filter reads once / recurring and every endpoint splits on subscriptionId", () => {
  const page = fs.readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8");
  assert.match(page, /value="ONE_TIME"[^>]*>\{dt\("لمرة واحدة"\)\}/);
  assert.match(page, /value="MONTHLY"[^>]*>\{dt\("دوري"\)\}/);
  const scope = fs.readFileSync("lib/dashboard/donation-chart-filter-scope.ts", "utf8");
  assert.match(scope, /ONE_TIME[\s\S]*subscriptionId: null[\s\S]*isSet: false/);
  assert.match(scope, /MONTHLY[\s\S]*subscriptionId: \{ not: null \}/);
  for (const file of ["app/api/donations/route.ts", "app/api/admin/donations/export/route.ts"]) {
    const src = fs.readFileSync(file, "utf8");
    assert.match(src, /donationType === "MONTHLY"|donationTypeFilter === "MONTHLY"/);
    assert.match(src, /subscriptionId: \{ not: null \}/);
  }
});
