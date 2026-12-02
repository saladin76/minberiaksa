import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("interactive transactions get a 30 s default, not Prisma's 5 s", () => {
  // 2026-11-30 logs: donation paths without their own options died at 5.1 s
  // ("Transaction already closed") while incrementing campaign totals.
  const src = readFileSync("lib/prisma.ts", "utf8");
  assert.match(src, /transactionOptions:\s*\{\s*maxWait:\s*10_000,\s*timeout:\s*30_000\s*\}/);
});

test("the homepage answers an unknown locale with 404 before formatting dates", () => {
  const src = readFileSync("app/[locale]/page.tsx", "utf8");
  const home = src.slice(src.indexOf("export default async function Home"));
  const guard = home.indexOf("notFound()"), format = home.indexOf("new Intl.DateTimeFormat");
  assert.ok(guard > 0 && format > guard, "the locale guard must come before the first date format");
});
