import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * `reconcileUnconfirmedDonations` depends on Prisma, PayPal and Albaraka clients that are not
 * worth mocking end to end for this change; these assertions pin the two things that changed
 * (2026-12-14, owner report: PayPal/Albaraka donations stuck unconfirmed for weeks, invisible
 * to staff) at the source level, the same way `donation-search-regression.test.ts` already does
 * for this codebase's other hard-to-mock DB-level logic.
 */

test("the unconfirmed-donation sweep rotates by last-checked time, not creation date", () => {
  const source = readFileSync("lib/donations/reconcile-unconfirmed.ts", "utf8");
  // createdAt ordering (either direction) lets a backlog bigger than one run's
  // cap permanently crowd out whichever end of the queue it doesn't favor.
  assert.match(source, /orderBy:\s*\{\s*reconciliationCheckedAt:\s*"asc"\s*\}/);
  assert.doesNotMatch(source, /orderBy:\s*\{\s*createdAt:/);
});

test("rows the sweep could not resolve this run are reported when stale, excluding whatever it just settled", () => {
  const source = readFileSync("lib/donations/reconcile-unconfirmed.ts", "utf8");
  assert.match(source, /STALE_UNCONFIRMED_DAYS\s*=\s*5/);
  assert.match(source, /resolvedIds\s*=\s*new Set\(\[\.\.\.summary\.credited,\s*\.\.\.summary\.markedFailed\]/);
  assert.match(source, /staleUnconfirmed:\s*Array<\{\s*donationId: string; provider: string \| null; amountUSD: number; ageDays: number\s*\}>/);
  assert.match(source, /!resolvedIds\.has\(donation\.id\)\s*&&\s*hoursSince\(donation\.createdAt\)\s*\/\s*24\s*>=\s*STALE_UNCONFIRMED_DAYS/);
});

test("the reconcile cron surfaces a stale-unconfirmed alert across every provider, not just successes", () => {
  const source = readFileSync("app/api/cron/reconcile-donations/route.ts", "utf8");
  assert.match(source, /DONATIONS_UNCONFIRMED_STALE/);
  assert.match(source, /summary\.staleUnconfirmed\.length > 0 && !dryRun/);
  assert.match(source, /byProvider/);
});
