import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { numberParam } from "../../lib/marketing/query-params";

/**
 * The marketing-intelligence routes read their window and page size from the
 * query string. The helper that did it treated a missing parameter as the
 * number zero, so the fallback was unreachable and the value clamped to the
 * minimum: a window meant to default to 7 days looked at today, and a `limit`
 * meant to default to 100 returned one row.
 *
 * The first test below is the bug itself. The rest fence in the edges around
 * it, because the failure was silent in both directions — nothing errored, the
 * answer was just smaller than anyone asked for.
 */

const ask = (query: string) =>
  ({ nextUrl: { searchParams: new URLSearchParams(query) } }) as unknown as Parameters<typeof numberParam>[0];

test("a parameter that is not there falls back, rather than clamping to the minimum", () => {
  /* The bug: Number(null) is 0, 0 is finite, so the fallback never ran and the
     clamp turned it into `min`. */
  assert.equal(numberParam(ask(""), "days", 7, 1, 90), 7);
  assert.equal(numberParam(ask("platform=META"), "days", 7, 1, 90), 7);
  assert.equal(numberParam(ask(""), "limit", 100, 1, 300), 100);
});

test("an empty value falls back too, and agrees with a junk value", () => {
  /* These disagreed before: "" is 0 and clamped, "abc" is NaN and fell back. */
  assert.equal(numberParam(ask("days="), "days", 7, 1, 90), 7);
  assert.equal(numberParam(ask("days=%20%20"), "days", 7, 1, 90), 7);
  assert.equal(numberParam(ask("days=abc"), "days", 7, 1, 90), 7);
});

test("a real zero still means zero, clamped into range", () => {
  /* Asking for 0 is a request, not an absence, and must not be mistaken for the
     fallback. With a floor of 1 it clamps; with a floor of 0 it stays 0. */
  assert.equal(numberParam(ask("days=0"), "days", 7, 1, 90), 1);
  assert.equal(numberParam(ask("offset=0"), "offset", 25, 0, 90), 0);
});

test("a value inside the range is taken as given", () => {
  assert.equal(numberParam(ask("days=30"), "days", 7, 1, 90), 30);
  assert.equal(numberParam(ask("limit=250"), "limit", 100, 1, 300), 250);
});

test("a value outside the range is clamped, not refused", () => {
  assert.equal(numberParam(ask("days=5000"), "days", 7, 1, 90), 90);
  assert.equal(numberParam(ask("days=-12"), "days", 7, 1, 90), 1);
});

test("fractions and oddities land somewhere sane", () => {
  assert.equal(numberParam(ask("days=7.9"), "days", 7, 1, 90), 7, "floored, not rounded up");
  assert.equal(numberParam(ask("days=1e3"), "days", 7, 1, 90), 90);
  assert.equal(numberParam(ask("days=Infinity"), "days", 7, 1, 90), 7, "not finite, so fallback");
  assert.equal(numberParam(ask("days=NaN"), "days", 7, 1, 90), 7);
});

test("the first value wins when a parameter is repeated", () => {
  assert.equal(numberParam(ask("days=14&days=90"), "days", 7, 1, 90), 14);
});

test("no marketing route keeps a private copy of this helper", () => {
  /* It was duplicated into six files and wrong in all six. One shared helper is
     the fix; a seventh copy would quietly undo it. */
  const root = "app/api/admin/marketing-intelligence";
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? walk(path) : path.endsWith(".ts") ? [path] : [];
    });

  const offenders = walk(root).filter((path) => /function numberParam\s*\(/.test(readFileSync(path, "utf8")));
  assert.deepEqual(offenders, [], "these declare their own numberParam instead of importing the shared one");
});

test("site-vs-platform reports the site's own totals even with nothing to compare against", () => {
  /* Every figure in `summary` is derived from the platform rows, so with no
     platform data the whole answer came back zero — including the site's own
     donations, which reads as "the site took no money". */
  const source = readFileSync("app/api/admin/marketing-intelligence/site-vs-platform/route.ts", "utf8");
  assert.match(source, /available: metrics\.length > 0/, "it says whether there was anything to compare");
  assert.match(source, /NO_PLATFORM_METRICS/);

  /* And the site's own totals are counted in the database over the whole
     window, never summed from the capped sample the matching uses: at 90 days
     the window can hold more donations than the cap, and a total taken from the
     newest 5,000 would understate the charity's income on the screen built to
     check its figures. */
  assert.match(source, /prisma\.donation\.count\(\{ where: siteWhere \}\)/, "exact count, not the sample's length");
  assert.match(source, /donationUsdSumFallback\(siteWhere\)/, "exact revenue, not a sum over the sample");
  assert.doesNotMatch(source, /donations\.reduce/, "nothing derives the site totals from the capped array");
  assert.match(source, /matchingSampleTruncated: siteDonationCount > donations\.length/, "and the cap is admitted where it still applies");
});
