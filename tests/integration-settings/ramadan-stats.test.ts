import test from "node:test";
import assert from "node:assert/strict";
import { ramadanStats } from "../../lib/minbar/ramadan-stats";
import { ramadanChargeAt, ramadanDate, type RamadanRule } from "../../lib/donations/ramadan-schedule";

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

test("Ramadan results: a charge that crosses UTC midnight (Maghrib far west of the date line) is still placed on its own scheduled day, not the day before/after", () => {
  // Reviewer finding on PR #369: bucketing a real charge by its own raw UTC calendar date put it on
  // the wrong Ramadan day whenever the charge's actual instant fell on a different UTC date than the
  // day label's civil date  which a Maghrib charge far west of the date line (e.g. American Samoa)
  // reliably does. This plan's day 5 is built to trigger exactly that crossing.
  const start = "2027-02-08";
  const samoaRule: RamadanRule = { kind: "ramadan", hijriYear: 1448, slot: "maghrib", lat: -14.27, lng: -170.7, days: [{ day: 5, amount: 30 }] };
  const chargedAt = ramadanChargeAt(samoaRule, start, 5);
  // Confirm this really does cross midnight UTC relative to day 5's own civil date (otherwise the test proves nothing).
  assert.notEqual(chargedAt.toISOString().slice(0, 10), ramadanDate(start, 5));
  const plans = [{ id: "p1", status: "ACTIVE", hasCard: true, createdAt: new Date(), donorId: "u1", scheduleRule: { kind: "ramadan", slot: "maghrib", lat: -14.27, lng: -170.7, days: [{ day: 5, amount: 30 }], intent: "self", projectIds: ["a"] } }];
  const donations = [{ subscriptionId: "p1", status: "PAID", amountUSD: 30, billingReason: "subscription_cycle", createdAt: chargedAt, items: [{ campaignId: "a", amountUSD: 30 }] }];
  const s = ramadanStats(plans, donations, start);
  assert.equal(s.collectedPerDay[4], 30, "day 5's own charge must land on day 5");
  assert.equal(s.collectedPerDay.reduce((a, b) => a + b, 0), 30, "and nowhere else");
});

test("Ramadan results: a same-day Fajr retry more than 12 hours late still counts for its own day, never the next one", () => {
  // Second review finding on PR #369: matching to the CLOSEST scheduled instant (not bounded to the
  // day's own window) read a very late same-day retry as the following day's charge instead, since
  // day n+1's own instant (~24h after day n's) was nearer. Cairo, Fajr: day n's charge is early morning,
  // so a retry 13 hours later is still well within day n's own civil day (it only ends at local midnight).
  const start = "2027-02-08";
  const cairoRule: RamadanRule = { kind: "ramadan", hijriYear: 1448, slot: "fajr", lat: 30.0444, lng: 31.2357, days: [{ day: 10, amount: 40 }, { day: 11, amount: 40 }] };
  const scheduledAt = ramadanChargeAt(cairoRule, start, 10);
  const lateRetry = new Date(scheduledAt.getTime() + 13 * 3_600_000);
  // Confirm the retry really does land closer to day 11's own instant than day 10's (otherwise this proves nothing).
  const day11At = ramadanChargeAt(cairoRule, start, 11).getTime();
  assert.ok(Math.abs(day11At - lateRetry.getTime()) < Math.abs(scheduledAt.getTime() - lateRetry.getTime()));
  const plans = [{ id: "p1", status: "ACTIVE", hasCard: true, createdAt: new Date(), donorId: "u1", scheduleRule: { kind: "ramadan", slot: "fajr", lat: 30.0444, lng: 31.2357, days: [{ day: 10, amount: 40 }, { day: 11, amount: 40 }], intent: "self", projectIds: ["a"] } }];
  const donations = [{ subscriptionId: "p1", status: "PAID", amountUSD: 40, billingReason: "subscription_cycle", createdAt: lateRetry, items: [{ campaignId: "a", amountUSD: 40 }] }];
  const s = ramadanStats(plans, donations, start);
  assert.equal(s.collectedPerDay[9], 40, "the late retry is still day 10's charge");
  assert.equal(s.collectedPerDay[10], 0, "never day 11's");
});

test("Ramadan results: without a startDate, collectedPerDay is simply never computed (no crash)", () => {
  const s = ramadanStats(
    [{ id: "p1", status: "ACTIVE", hasCard: true, createdAt: new Date(), donorId: "u1", scheduleRule: rule([[1, 50]]) }],
    [{ subscriptionId: "p1", status: "PAID", amountUSD: 50, billingReason: "subscription_cycle", createdAt: new Date() }]
  );
  assert.deepEqual(s.collectedPerDay, Array.from({ length: 30 }, () => 0));
});
