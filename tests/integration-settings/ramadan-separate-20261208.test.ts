import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ramadanAfterDecline, RAMADAN_RETRY_MINUTES } from "../../lib/donations/ramadan-billing";
import { parseRamadanRule, ramadanChargeAt } from "../../lib/donations/ramadan-schedule";
import { ramadanStats } from "../../lib/minbar/ramadan-stats";

const read = (p: string) => readFileSync(p, "utf8");
const START = "2026-12-07", H = 3600_000;
const raw = (slot: "fajr" | "maghrib") => ({ kind: "ramadan", hijriYear: 1448, slot, lat: 41.0082, lng: 28.9784, projectIds: ["a", "b"], days: Array.from({ length: 30 }, (_, i) => ({ day: i + 1, amount: i >= 20 ? 4 : 2 })) });
const at = (slot: "fajr" | "maghrib", day: number) => ramadanChargeAt(parseRamadanRule(raw(slot))!, START, day);

test("a declined Ramadan day is retried every hour until that day ends, then the plan moves to its next day", () => {
  assert.equal(RAMADAN_RETRY_MINUTES, 60);
  for (const slot of ["maghrib", "fajr"] as const) {
    let now = at(slot, 2), tries = 0;
    for (;;) {
      const next = ramadanAfterDecline(raw(slot), START, [], now);
      if ("retryAt" in next) { assert.equal(next.retryAt.getTime() - now.getTime(), H); now = next.retryAt; tries++; assert.ok(tries < 30); continue; }
      assert.equal(next.skipTo.done, false);
      if (!next.skipTo.done) {
        assert.equal(next.skipTo.nextBillingDate.getTime(), at(slot, 3).getTime(), "day 3 at its own time, not a late retry of day 2");
        assert.equal(next.skipTo.amount, 2, "the missed day's amount is not added to the next");
        assert.deepEqual(next.skipTo.items, [{ campaignId: "a", amount: 1 }, { campaignId: "b", amount: 1 }]);
      }
      break;
    }
    assert.ok(now.getTime() < at(slot, 3).getTime(), "no attempt of day 2 runs into day 3");
    assert.ok(tries >= (slot === "maghrib" ? 6 : 15), `${slot}: tried through the rest of the day (${tries})`);
  }
});

test("the last day ending unpaid completes the schedule; a broken rule ends it; nothing is charged twice", () => {
  let now = at("maghrib", 30);
  for (;;) { const next = ramadanAfterDecline(raw("maghrib"), START, [], now); if ("retryAt" in next) { now = next.retryAt; continue; } assert.deepEqual(next.skipTo, { done: true, nextBillingDate: null }); break; }
  assert.deepEqual(ramadanAfterDecline({ kind: "nope" }, START, [], new Date()), { skipTo: { done: true, nextBillingDate: null } });
  const scheduler = read("lib/donations/albaraka-recurring.ts");
  assert.match(scheduler, /sub\.frequency === "RAMADAN" && kind !== "hard"/, "a hard decline still stops the plan");
  assert.match(scheduler, /: \{ amount: skipTo\.amount, amountUSD: skipTo\.amount, nextBillingDate: skipTo\.nextBillingDate, chargeAttempts: 0,/);
  assert.match(scheduler, /shouldTellDonorAboutDecline\(attempt, !retryAt && !skipTo, kind\)/);
});

test("collected is the scheduled days paid by running schedules; card checks and finished schedules are shown apart", () => {
  const plan = (id: string, status: string) => ({ id, status, hasCard: true, createdAt: new Date(), donorId: "u", scheduleRule: raw("maghrib") });
  const paid = (subscriptionId: string, amountUSD: number, billingReason: string | null) => ({ subscriptionId, status: "PAID", amountUSD, billingReason });
  const s = ramadanStats([plan("run", "ACTIVE"), plan("old", "CANCELLED")], [paid("run", 1, null), paid("run", 2, "subscription_cycle"), paid("run", 2, "subscription_cycle"), paid("old", 1, null), paid("old", 2, "subscription_cycle"), paid("old", 1, null)]);
  assert.deepEqual([s.collected, s.verification, s.endedCollected], [4, 1, 4]);
});

test("a Ramadan schedule is kept out of the recurring plans everywhere", () => {
  assert.match(read("app/api/admin/subscriptions/route.ts"), /if \(!sp\.get\("subscriptionId"\)\) where\.AND = \[[^\n]*\{ NOT: \{ frequency: "RAMADAN" \} \}\];/);
  assert.match(read("app/api/admin/subscriptions/overview/stats/route.ts"), /AND: \[buildSubscriptionScopeWhere\(categoryId, campaignId, referralId\), \{ NOT: \{ frequency: "RAMADAN" \} \}\]/);
  assert.match(read("app/api/admin/subscriptions/[id]/route.ts"), /if \(sub\.frequency === "RAMADAN"\) return NextResponse\.json\(\{[^\n]*code: "RAMADAN_SCHEDULE" \}, \{ status: 409 \}\);/);
  assert.match(read("app/api/users/[id]/route.ts"), /AND: \[subscriptionLifecycleWhere\("ACTIVE"\), \{ NOT: \{ frequency: "RAMADAN" \} \}\]/);
  const profile = read("app/[locale]/profile/page.tsx");
  assert.match(profile, /recurringRows = allRows\.filter\(\(d\) => d\.frequency !== "RAMADAN"\), ramadanRows = allRows\.filter\(\(d\) => d\.frequency === "RAMADAN"\)/);
  assert.match(profile, /data-ramadan-schedules>\{block\(ramadanRows, tRamadan\("title"\)\)\}/);
});
