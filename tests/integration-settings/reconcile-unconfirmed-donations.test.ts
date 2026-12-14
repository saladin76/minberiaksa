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

test("PayFor rows (including a PAYFOR_UNVERIFIED_APPROVAL approval) are asked of the bank via the same OrderInquiry framework Albaraka and the dashboard's manual Inquire button use, not left alone unconditionally", () => {
  const source = readFileSync("lib/donations/reconcile-unconfirmed.ts", "utf8");
  // No more unconditional early-exit for a hash-mismatch approval: it must fall through to a
  // real recovery attempt like every other row, not wait on a human forever (2026-12-14,
  // owner report: PayFor donations don't register, and PayFor had no automated recovery path).
  assert.doesNotMatch(source, /if \(donation\.providerErrorMessage === PAYFOR_UNVERIFIED_APPROVAL\) \{/);
  const match = source.match(/if \(donation\.provider === "PAYFOR"\) \{[\s\S]{0,3000}?\n {4}\}/);
  assert.ok(match, "PAYFOR must have its own branch in the sweep, mirroring ALBARAKA's");
  const block = match[0];
  // Gated the same way Albaraka's own `!isAlbarakaConfigured` check is: unconfigured banks are
  // a no-op, not an error, until the owner sets the PayFor env vars.
  assert.match(block, /bankOperationsReady\(/);
  assert.match(block, /callBankOperation\(/);
  assert.match(block, /"INQUIRE"/);
  // A successful inquiry settles through the new shared PayFor settlement function, and its
  // identity (amount AND currency) is re-checked before crediting anything, the same
  // belt-and-suspenders the Albaraka branch above already applies to its own bank-inquiry
  // answer. Neither field may be silently missing (vercel[bot] review, 2026-12-14: an absent
  // PurchAmount or Currency used to fall through and credit the donation's full recorded
  // value regardless of what the bank actually confirmed).
  assert.match(block, /!safe\.PurchAmount/);
  assert.match(block, /!safe\.Currency/);
  assert.match(block, /settlePayForDonation\(/);
  assert.match(block, /sale\.amountMinor/);
  assert.match(block, /sale\.currencyCode/);
  assert.match(block, /summary\.credited\.push/);
  // A bank-confirmed decline (not just silence/ambiguity) is the only thing allowed to mark a
  // PAID-but-unconfirmed PayFor row FAILED, and only once it's old enough to stop waiting.
  assert.match(block, /reply\.state === "DECLINED"/);
  assert.match(block, /ageHours >= staleAfterHours/);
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
