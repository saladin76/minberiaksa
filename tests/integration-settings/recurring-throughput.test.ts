import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Ramadan (2026-12-02 audit): plans were charged one at a time, 50 per run,
// every 15 minutes (200 an hour), so a Maghrib wave would be charged late.
test("recurring plans are charged by a small worker pool, 200 per run, every 2 minutes", () => {
  const src = readFileSync("lib/donations/albaraka-recurring.ts", "utf8");
  assert.match(src, /options\.limit \?\? 200/);
  assert.match(src, /RECURRING_CONCURRENCY\) \|\| 4, 8/);
  assert.match(src, /withRecurringLease\(prisma, sub, now, \(\) => chargeOne\(sub, now, false\)\)/, "each plan still charges inside its lease");
  const cron = JSON.parse(readFileSync("vercel.json", "utf8")).crons.find((c: { path: string }) => c.path === "/api/cron/recurring-charges");
  assert.equal(cron.schedule, "*/2 * * * *");
});
