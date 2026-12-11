import test from "node:test";
import assert from "node:assert/strict";
import { ramadanStats } from "../../lib/minbar/ramadan-stats";

const rule = (days: [number, number][], extra: Record<string, unknown> = {}) => ({ kind: "ramadan", days: days.map(([day, amount]) => ({ day, amount })), slot: "maghrib", intent: "self", projectIds: ["a", "b"], ...extra });

test("Ramadan results: only card-confirmed active plans count as scheduled; per-day, projects, splits and collected", () => {
  const plans = [
    { id: "p1", status: "ACTIVE", hasCard: true, createdAt: new Date(), donorId: "u1", scheduleRule: rule([[1, 50], [27, 300]], { intent: "parents" }) },
    { id: "p2", status: "ACTIVE", hasCard: true, createdAt: new Date(), donorId: "u2", scheduleRule: rule([[27, 100]], { slot: "fajr", projectIds: ["a"] }) },
    { id: "p3", status: "ACTIVE", hasCard: false, createdAt: new Date(), donorId: "u3", scheduleRule: rule([[1, 999]]) },
    { id: "p4", status: "PAYMENT_FAILED", hasCard: true, createdAt: new Date(), donorId: "u4", scheduleRule: rule([[2, 20]]) },
  ];
  const s = ramadanStats(plans, [{ subscriptionId: "p1", status: "PAID", amountUSD: 50 }, { subscriptionId: "p4", status: "FAILED", amountUSD: 20 }, { subscriptionId: "x", status: "PAID", amountUSD: 1000 }]);
  assert.deepEqual([s.confirmed, s.awaitingCard, s.stopped, s.donors], [2, 1, 1, 2]);
  assert.equal(s.scheduledTotal, 450); assert.equal(s.perDay[0], 50); assert.equal(s.perDay[26], 400);
  assert.deepEqual(s.slot, { fajr: 1, maghrib: 1 }); assert.deepEqual(s.intent, { self: 1, parents: 1, other: 0 });
  assert.deepEqual(s.projects, [{ id: "a", total: 275 }, { id: "b", total: 175 }]);
  assert.equal(s.collected, 50); assert.equal(s.failedCharges, 1);
});

test("Ramadan results: what actually came in, by day and by project, counts any plan (running or ended) and excludes the card check", () => {
  const start = "2027-02-08";
  const onDay = (n: number) => new Date(Date.UTC(2027, 1, 8 + (n - 1), 10, 0, 0));
  const plans = [
    { id: "p1", status: "ACTIVE", hasCard: true, createdAt: new Date(), donorId: "u1", scheduleRule: rule([[1, 50]]) },
    // A plan that is no longer running must still count toward what it actually collected while it was.
    { id: "p5", status: "CANCELLED", hasCard: true, createdAt: new Date(), donorId: "u5", scheduleRule: rule([[2, 40]], { projectIds: ["a"] }) },
  ];
  const donations = [
    // The $1 card check (billingReason: null): real money, but never a day's or a project's collection.
    { subscriptionId: "p1", status: "PAID", amountUSD: 1, billingReason: null, createdAt: onDay(1), items: [{ campaignId: "a", amountUSD: 0.5 }, { campaignId: "b", amountUSD: 0.5 }] },
    { subscriptionId: "p1", status: "PAID", amountUSD: 50, billingReason: "subscription_cycle", createdAt: onDay(1), items: [{ campaignId: "a", amountUSD: 25 }, { campaignId: "b", amountUSD: 25 }] },
    { subscriptionId: "p5", status: "PAID", amountUSD: 40, billingReason: "subscription_cycle", createdAt: onDay(2), items: [{ campaignId: "a", amountUSD: 40 }] },
  ];
  const s = ramadanStats(plans, donations, start);
  assert.equal(s.collectedPerDay[0], 50);
  assert.equal(s.collectedPerDay[1], 40);
  assert.ok(s.collectedPerDay.slice(2).every((v) => v === 0));
  assert.deepEqual(s.collectedByProject.find((p) => p.id === "a"), { id: "a", total: 65 });
  assert.deepEqual(s.collectedByProject.find((p) => p.id === "b"), { id: "b", total: 25 });
});

test("Ramadan results: without a startDate, collectedPerDay is simply never computed (no crash)", () => {
  const s = ramadanStats(
    [{ id: "p1", status: "ACTIVE", hasCard: true, createdAt: new Date(), donorId: "u1", scheduleRule: rule([[1, 50]]) }],
    [{ subscriptionId: "p1", status: "PAID", amountUSD: 50, billingReason: "subscription_cycle", createdAt: new Date() }]
  );
  assert.deepEqual(s.collectedPerDay, Array.from({ length: 30 }, () => 0));
});
