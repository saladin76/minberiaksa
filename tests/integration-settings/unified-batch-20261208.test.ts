import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { reductionFreezeMs, subscriptionReductionEligibility } from "../../lib/donations/subscription-reduction-policy";

const read = (p: string) => readFileSync(p, "utf8");
const route = read("app/api/admin/subscriptions/[id]/route.ts");
const panel = read("components/dashboard/SubscriptionRequestsPanel.tsx");
const monthly = read("app/(dashboard)/dashboard/monthly/page.tsx");
const H = 3600_000;

test("a daily plan can be reduced; weekly and monthly plans keep the day-long freeze", () => {
  const now = new Date("2026-12-08T10:00:00Z");
  const plan = (frequency: string, hours: number) => subscriptionReductionEligibility({ status: "ACTIVE", nextBillingDate: new Date(now.getTime() + hours * H), chargeAttempts: 0, frequency }, now);
  assert.equal(reductionFreezeMs("DAILY"), H);
  assert.equal(reductionFreezeMs("MONTHLY"), 24 * H);
  assert.equal(reductionFreezeMs(undefined), 24 * H);
  assert.equal(plan("DAILY", 20).allowed, true, "20 hours before a daily charge");
  assert.equal(plan("DAILY", 0.5).reason, "BILLING_DUE_SOON", "the last hour stays frozen");
  assert.equal(plan("MONTHLY", 20).reason, "BILLING_DUE_SOON");
  assert.equal(plan("FRIDAY", 20).reason, "BILLING_DUE_SOON");
  assert.equal(plan("MONTHLY", 30).allowed, true);
  // The other gates are untouched: a pending retry or an inactive plan is still refused.
  assert.equal(subscriptionReductionEligibility({ status: "ACTIVE", nextBillingDate: new Date(now.getTime() + 99 * H), chargeAttempts: 2, frequency: "DAILY" }, now).reason, "RETRY_PENDING");
  assert.equal(subscriptionReductionEligibility({ status: "PAYMENT_FAILED", nextBillingDate: new Date(now.getTime() + 99 * H), frequency: "DAILY" }, now).reason, "PLAN_INACTIVE");
});

test("team support goes down with the gift, in the same proportion, in the same write", () => {
  assert.match(route, /const newTeamSupport = sub\.teamSupport > 0 \? Math\.round\(sub\.teamSupport \* \(newAmount \/ sub\.amount\) \* 100\) \/ 100 : 0;/);
  assert.match(route, /data: \{ amount: newAmount, amountUSD: usd, teamSupport: newTeamSupport, amountChangeLock: null, amountChangeStartedAt: null \}/);
  assert.match(route, /oldTeamSupport: sub\.teamSupport, newTeamSupport/, "both figures are in the audit record");
  const support = (old: number, from: number, to: number) => (old > 0 ? Math.round(old * (to / from) * 100) / 100 : 0);
  assert.equal(support(12, 100, 10), 1.2);
  assert.equal(support(0, 100, 10), 0);
  assert.equal(support(0.5, 3, 2), 0.33);
  assert.doesNotMatch(route, /amount > sub\.amount|amount <= sub\.amount \? /, "raising an amount is still not possible here");
  assert.match(route, /amount >= sub\.amount/);
});

test("a request is executed and closed in one confirmed step, and never closed when the plan change failed", () => {
  assert.match(panel, /row\.kind === "CANCEL" && planStatus !== "CANCELLED"/);
  assert.match(panel, /consentMethod: "DONOR_REQUEST", consentEvidence: `Donor account request \$\{row\.id\}`, consentRequestId: row\.id/);
  const body = panel.slice(panel.indexOf("const executeAndClose"), panel.indexOf("const ageDays"));
  assert.ok(body.indexOf("/api/admin/subscriptions/") < body.indexOf("if (!changed.ok) throw") && body.indexOf("if (!changed.ok) throw") < body.indexOf('status: "COMPLETED"'), "the plan first; the request only after it succeeded");
  assert.match(panel, /data-execute disabled=\{[^}]*\} onClick=\{\(\) => setConfirming\(true\)\}/, "the first press only asks");
  assert.match(panel, /data-execute-confirm/);
  assert.match(panel, /data-request-age/);
});

test("cancelling a plan from the list asks first; other status moves do not", () => {
  assert.match(monthly, /if \(v === "CANCELLED"\) \{ setCancelAsk\(/);
  assert.match(monthly, /data-cancel-confirm/);
  assert.match(monthly, /void handleSubscriptionStatusChange\(ask\.id, "CANCELLED", ask\.previous\)/);
});

test("waqf purchases, certificates and bank refusals are shown for what they are", () => {
  assert.match(read("app/api/donations/route.ts"), /waqfItems: \{ select: \{ unit: true, count: true, amount: true \} \}/);
  assert.match(read("app/(dashboard)/dashboard/page.tsx"), /data-waqf-line/);
  assert.match(read("app/api/users/[id]/donations/route.ts"), /certificates: certificatesOf\.get\(d\.id\) \?\? \[\]/);
  assert.match(read("components/dashboard/UserDonationsTable.tsx"), /data-certificates/);
  assert.match(monthly, /data-decline-reason/);
  assert.match(read("app/api/admin/subscriptions/overview/stats/route.ts"), /distinct: \["subscriptionId"\]/);
  assert.match(read("app/[locale]/profile/page.tsx"), /toLocaleDateString\(withLatn\(locale\),/);
  assert.doesNotMatch(read("app/[locale]/profile/page.tsx"), /withLatn\(locale\) === "ar"/, "that comparison was never true, so every language got the browser's dates");
});
