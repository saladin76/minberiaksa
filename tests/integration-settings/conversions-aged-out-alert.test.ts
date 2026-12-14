import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * `resumeMissingConversions` only ever retries a donation whose `paidAt` is within its 6-day
 * look-back window. A donation that aged out of that window with its ad-tracking conversion
 * still unsent used to be silent forever  no alert, no retry (2026-12-14, background audit
 * finding). These assertions pin the new `agedOut` reporting at the source level, the same way
 * `reconcile-unconfirmed-donations.test.ts` pins `staleUnconfirmed`.
 */

test("resumeMissingConversions reports donations that aged out of the 6-day retry window, not just ones it retried past the cap", () => {
  const source = readFileSync("lib/tracking/resume-missing-conversions.ts", "utf8");
  assert.match(source, /agedOut:\s*Array<\{\s*donationId:\s*string;\s*ageDays:\s*number\s*\}>/);
  // Must be a genuinely separate query from `owing`  paidAt strictly BEFORE the look-back
  // window, not within it (that's `owing`'s job), so the two sets don't overlap or double-count.
  assert.match(source, /lt:\s*new Date\(nowMs - LOOK_BACK_MS\)/);
  // ...and bounded below, so pre-field legacy donations (null by construction) never flood the report.
  assert.match(source, /gte:\s*new Date\(nowMs - LOOK_BACK_MS - AGED_OUT_REPORT_MS\)/);
  assert.match(source, /donationFieldEmpty\("conversionEventsSentAt"\)/);
});

test("the resume-dispatches cron surfaces a permanently-missed alert when conversions aged out", () => {
  const source = readFileSync("app/api/cron/resume-dispatches/route.ts", "utf8");
  assert.match(source, /CONVERSIONS_PERMANENTLY_MISSED/);
  assert.match(source, /conversions\.agedOut\.length > 0/);
  assert.match(source, /writeAuditLog/);
  // One alert per 12 hours, not one per cron run.
  assert.match(source, /alertedRecently/);
});
