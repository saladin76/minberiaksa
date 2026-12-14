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

test("a permanently-skipped PayFor row still gets a check time, so it rotates out of the queue's front", () => {
  const source = readFileSync("lib/donations/reconcile-unconfirmed.ts", "utf8");
  // PAYFOR_UNVERIFIED_APPROVAL waits on a human and never ages out on its own; under
  // reconciliationCheckedAt ordering a row that never gets stamped sits at the front of
  // every run forever. It must be stamped (outside dry runs) even though it's left alone.
  const match = source.match(
    /if \(donation\.providerErrorMessage === PAYFOR_UNVERIFIED_APPROVAL\) \{[\s\S]{0,400}?\n {4}\}/,
  );
  assert.ok(match, "PAYFOR_UNVERIFIED_APPROVAL must be handled in its own branch, separate from the minAgeHours skip");
  const block = match[0];
  assert.match(block, /if \(!dryRun\)/);
  assert.match(block, /reconciliationCheckedAt:\s*now/);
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
