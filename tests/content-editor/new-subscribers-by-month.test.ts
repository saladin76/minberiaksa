import test from "node:test";
import assert from "node:assert/strict";
import { monthSequence, newSubscribersByMonth, type NewPlanRow } from "../../lib/dashboard/new-subscribers";

const plan = (id: string, donorId: string | null, at: string, extra: Partial<NewPlanRow> = {}): NewPlanRow => ({ id, donorId, createdAt: new Date(at), status: "ACTIVE", amountUSD: 10, frequency: "MONTHLY", ...extra });

test("monthSequence counts back across a year boundary, oldest first", () => {
  assert.deepEqual(monthSequence("2026-02", 4), ["2025-11", "2025-12", "2026-01", "2026-02"]);
  assert.deepEqual(monthSequence("2026-12", 1), ["2026-12"]);
});

test("new subscribers are buckets of activated plans by Istanbul month, split from unpaid ones", () => {
  const months = monthSequence("2026-12", 2);
  const rows = [
    plan("a", "d1", "2026-11-10T10:00:00Z"),
    plan("b", "d1", "2026-11-20T10:00:00Z"),            // same donor, second plan: not a new donor again
    plan("c", "d2", "2026-11-30T21:30:00Z"),            // 00:30 on 1 Dec in Istanbul
    plan("d", "d3", "2026-12-05T10:00:00Z", { status: "CANCELLED" }),
    plan("e", "d4", "2026-12-06T10:00:00Z"),            // never paid
    plan("f", "d5", "2026-12-07T10:00:00Z", { amountUSD: 1, frequency: "DAILY" }),
  ];
  const result = newSubscribersByMonth(months, rows, new Set(["a", "b", "c", "d", "f"]), new Set(["d3"]));
  assert.deepEqual(result[0], { month: "2026-11", created: 2, activated: 2, awaitingFirstPayment: 0, newDonors: 1, cancelledSince: 0, monthlyUSD: 20 });
  assert.equal(result[1]!.created, 4);
  assert.equal(result[1]!.activated, 3);
  assert.equal(result[1]!.awaitingFirstPayment, 1);
  assert.equal(result[1]!.cancelledSince, 1);
  assert.equal(result[1]!.newDonors, 2, "d2 (Dec in Istanbul) and d5; d3 already subscribed earlier");
  assert.equal(result[1]!.monthlyUSD, 10 + 10 + 30.44);
});

test("plans outside the requested months are ignored", () => {
  const result = newSubscribersByMonth(["2026-12"], [plan("x", "d", "2026-10-01T10:00:00Z")], new Set(["x"]), new Set());
  assert.equal(result[0]!.created, 0);
});

test("the recurring page shows the panel, starts its tables with the headline figures, and refreshes without the cache after a change", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync("app/(dashboard)/dashboard/monthly/page.tsx", "utf8");
  assert.match(page, /<NewSubscribersPanel filters=\{\{ categoryId: selectedCategory, campaignId: selectedCampaign, frequency: frequencyFilter \}\} \/>/);
  assert.doesNotMatch(page, /useEffect\(\(\) => \{\s*if \(loading\) return;\s*set(Donations|Subs)Page\(1\)/, "the tables must not wait for the stats request");
  assert.match(page, /fetchStats\(true\),\s*fetchChartData\(true\),\s*fetchDayOfMonth\(true\),\s*fetchCountries\(true\)/);
  for (const route of ["stats", "chart", "day-of-month", "new-subscribers"]) {
    const source = readFileSync(`app/api/admin/subscriptions/overview/${route}/route.ts`, "utf8");
    assert.match(source, /adminCacheGet/, route);
    assert.match(source, /isFreshRequest/, route);
  }
});
