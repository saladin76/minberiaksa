import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// The pure rule is re-stated here from source so the test needs no database client.
const lib = fs.readFileSync("lib/dashboard/donation-overview-recovery.ts", "utf8");
const body = lib.slice(lib.indexOf("export const SUPERSEDED_ATTEMPT_WINDOW_MS"), lib.indexOf("/** Idempotent. Marks the donor's failed attempts"));
const js = body
  .replace(/export type SupersedeRow = \{[\s\S]*?\};\n/, "")
  .replace(/const supersedeSelect = \{[\s\S]*?satisfies Prisma\.DonationSelect;\n/, "")
  .replace(/export /g, "")
  .replace(/\((row|failed): SupersedeRow(, settled: SupersedeRow)?\)(: boolean)?/g, (_m, a, b) => `(${a}${b ? ", settled" : ""})`);
const { isSupersededFailedAttempt, SUPERSEDED_ATTEMPT_WINDOW_MS } = new Function(`${js}; return { isSupersededFailedAttempt, SUPERSEDED_ATTEMPT_WINDOW_MS };`)() as {
  isSupersededFailedAttempt: (failed: Record<string, unknown>, settled: Record<string, unknown>) => boolean; SUPERSEDED_ATTEMPT_WINDOW_MS: number;
};

const at = (iso: string) => new Date(iso);
const failed = (over: Record<string, unknown> = {}) => ({ id: "f", donorId: "d1", status: "FAILED", paidAt: null, createdAt: at("2026-12-07T05:36:00Z"), ...over });
const paid = (over: Record<string, unknown> = {}) => ({ id: "p", donorId: "d1", status: "PAID", paidAt: at("2026-12-07T05:40:00Z"), createdAt: at("2026-12-07T05:39:00Z"), ...over });

test("a failed attempt is superseded by the same donor's success within 24 hours, whatever the amount, project or gateway", () => {
  assert.equal(SUPERSEDED_ATTEMPT_WINDOW_MS, 24 * 60 * 60 * 1000);
  assert.equal(isSupersededFailedAttempt(failed(), paid()), true, "the case seen on 2026-12-07: failed 08:36, paid 08:40, another project");
  assert.equal(isSupersededFailedAttempt(failed(), paid({ paidAt: at("2026-12-08T05:36:00Z") })), true, "exactly 24 h");
  assert.equal(isSupersededFailedAttempt(failed(), paid({ paidAt: at("2026-12-08T05:36:01Z") })), false, "24 h and a second");
});

test("it is not superseded by an earlier success, another donor, or an unsettled row", () => {
  assert.equal(isSupersededFailedAttempt(failed(), paid({ paidAt: at("2026-12-07T05:30:00Z") })), false, "the success came first");
  assert.equal(isSupersededFailedAttempt(failed(), paid({ donorId: "d2" })), false);
  assert.equal(isSupersededFailedAttempt(failed(), paid({ paidAt: null })), false, "PAID without paidAt is not settled");
  assert.equal(isSupersededFailedAttempt(failed({ status: "PAID" }), paid()), false);
  assert.equal(isSupersededFailedAttempt(failed({ overviewRecoveredByDonationId: "x" }), paid()), false, "already linked");
});

test("automatic renewals are left out on both sides", () => {
  assert.equal(isSupersededFailedAttempt(failed({ billingReason: "subscription_cycle" }), paid()), false, "a failed renewal still needs follow-up");
  assert.equal(isSupersededFailedAttempt(failed({ providerTxnType: "RecurringSale" }), paid()), false);
  assert.equal(isSupersededFailedAttempt(failed(), paid({ billingReason: "subscription_cycle" })), false, "a renewal is not the donor retrying");
  assert.equal(isSupersededFailedAttempt(failed({ billingReason: "subscription_create" }), paid()), true, "a failed first payment of a plan is a manual attempt");
});

test("the rule runs at settlement and is applied by the list, the chart and the export together", () => {
  assert.match(fs.readFileSync("lib/events/dispatch.ts", "utf8"), /await linkSupersededFailedAttempts\(donationId\);/);
  assert.match(lib, /data: \{ overviewRecoveredByDonationId: settled\.id \}/);
  assert.doesNotMatch(lib.slice(lib.indexOf("export async function linkSupersededFailedAttempts")), /status: "PAID"\s*\}|delete|paidAt:\s*new/, "display marker only");
  const page = fs.readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8");
  assert.equal((page.match(/params\.set\("hideRecoveredFailures", "all"\)/g) ?? []).length, 2, "list and chart");
  assert.match(page, /hideRecoveredFailures: selectedUserId === "all" \? \("all" as const\) : false/, "export; one donor's view keeps every attempt");
  assert.match(fs.readFileSync("app/api/admin/donations/chart/route.ts", "utf8"), /hideRecoveredFailures && d\.status === 'FAILED' && d\.overviewRecoveredByDonationId\) continue;/);
  assert.match(fs.readFileSync("app/api/donations/route.ts", "utf8"), /hideRecoveredParam === "all" \|\|/);
  assert.match(fs.readFileSync("app/api/admin/donations/export/route.ts", "utf8"), /hideRecoveredParam === "all" \|\|/);
});
