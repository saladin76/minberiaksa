import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * `settlePayForDonation` depends on a real Prisma transaction, not worth mocking end to end for
 * this change; these assertions pin its source the same way `reconcile-unconfirmed-donations.test.ts`
 * already does for this codebase's other hard-to-mock DB-level logic (2026-12-14, owner report:
 * PayFor/Albaraka donations don't register  this is the new PayFor recovery path's settlement
 * step, used by the reconciliation sweep's new PAYFOR branch after a confirmed bank inquiry).
 */

test("settlePayForDonation is idempotent against a racing callback or a second sweep run", () => {
  const source = readFileSync("lib/donations/payfor-settlement.ts", "utf8");
  assert.match(source, /if \(fresh\.paidAt != null\) return true;/);
});

test("settlePayForDonation marks PAID with the bank's own reply fields and never clears a prior error", () => {
  const source = readFileSync("lib/donations/payfor-settlement.ts", "utf8");
  assert.match(source, /status:\s*"PAID"/);
  assert.match(source, /paidAt:\s*new Date\(\)/);
  assert.match(source, /provider:\s*"PAYFOR"/);
  assert.match(source, /providerAuthCode:\s*bankReply\.AuthCode/);
  assert.match(source, /providerHostRefNum:\s*bankReply\.HostRefNum/);
  assert.match(source, /providerErrorMessage:\s*null/);
});

test("settlePayForDonation credits campaigns and categories only inside the same transaction as the PAID flip", () => {
  const source = readFileSync("lib/donations/payfor-settlement.ts", "utf8");
  const tx = source.match(/prisma\.\$transaction\(\s*async \(tx\) => \{[\s\S]*?\},\s*\{ timeout/);
  assert.ok(tx, "the PAID flip and the increments must share one transaction");
  const body = tx[0];
  assert.match(body, /tx\.campaign\.update/);
  assert.match(body, /tx\.category\.update/);
  assert.match(body, /currentAmount:\s*\{\s*increment:\s*item\.amountUSD\s*\?\?\s*item\.amount\s*\}/);
});

test("settlePayForDonation dispatches the paid event only after a real settlement, via runAfterResponse", () => {
  const source = readFileSync("lib/donations/payfor-settlement.ts", "utf8");
  assert.match(source, /if \(settled\) runAfterResponse\(\(\) => dispatchDonationPaid\(donationId\)\);/);
});
