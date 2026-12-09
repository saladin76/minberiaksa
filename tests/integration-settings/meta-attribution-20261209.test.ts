import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { applyServerClick, fbcShadowFromCookieHeader, fbcShadowToSet, parseFbcShadow, trackingRefused, validFbclid, FBC_SHADOW_COOKIE } from "../../lib/attribution/server-click-cookie";
import { sanitizeDonationAttribution } from "../../lib/attribution/sanitize";
import { conversionRetryDue } from "../../lib/tracking/conversion-retry-policy";

const read = (p: string) => fs.readFileSync(p, "utf8");
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const DAY = 86_400_000;
const CLICK = "IwY2xjawN1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-abc";
const headers = (h: Record<string, string>) => ({ get: (name: string) => h[name.toLowerCase()] ?? null });

test("the server keeps an ad click where Safari's script-cookie cap cannot expire it", () => {
  // A page request carrying fbclid gets the cookie; the value is the first-seen time and the click id.
  assert.equal(fbcShadowToSet(CLICK, undefined, false, NOW), `${NOW}.${CLICK}`);
  // The same click seen again (a reload, a second landing) keeps its ORIGINAL time: no rewrite.
  assert.equal(fbcShadowToSet(CLICK, `${NOW - 3 * DAY}.${CLICK}`, false, NOW), null);
  // A different click replaces it.
  assert.equal(fbcShadowToSet(`${CLICK}2`, `${NOW - 3 * DAY}.${CLICK}`, false, NOW), `${NOW}.${CLICK}2`);
  // No click id, an unresolved ad macro, junk, or an over-long value: nothing is stored.
  for (const bad of [null, "", "{{fbclid}}", "short", "has space in it 123456", "x".repeat(401), "a<script>alert(1)</script>bcdefg"]) {
    assert.equal(validFbclid(bad), false);
    assert.equal(fbcShadowToSet(bad, undefined, false, NOW), null);
  }
  // A visitor who refused tracking gets no cookie.
  assert.equal(fbcShadowToSet(CLICK, undefined, true, NOW), null);
  assert.equal(trackingRefused(headers({ "sec-gpc": "1" })), true);
  assert.equal(trackingRefused(headers({ dnt: "1" })), true);
  assert.equal(trackingRefused(headers({ cookie: "currency=USD; tracking_consent=denied" })), true);
  assert.equal(trackingRefused(headers({ cookie: "currency=USD" })), false);
  // The cookie is read back only while inside the site's 30-day window, and never from the future.
  assert.deepEqual(parseFbcShadow(`${NOW - 29 * DAY}.${CLICK}`, NOW), { fbclid: CLICK, seenAtMs: NOW - 29 * DAY });
  assert.equal(parseFbcShadow(`${NOW - 31 * DAY}.${CLICK}`, NOW), null);
  assert.equal(parseFbcShadow(`${NOW + DAY}.${CLICK}`, NOW), null);
  assert.equal(parseFbcShadow(`123.${CLICK}`, NOW), null);
  assert.equal(parseFbcShadow("garbage", NOW), null);
});

test("a donation's click id is completed from the server's copy, with the true click time", () => {
  const seen = NOW - 2 * DAY;
  const cookie = `${seen}.${CLICK}`;
  const trueFbc = `fb.1.${seen}.${CLICK}`;
  // iPhone, two days after the ad: the script cookies are gone, the browser sends no click id at all.
  assert.deepEqual(applyServerClick({ utm_source: "direct" }, cookie, NOW), { utm_source: "direct", fbclid: CLICK, fbc: trueFbc });
  // The browser still had fbclid but rebuilt fbc at donation time: the real first sighting is restored.
  assert.equal(applyServerClick({ fbclid: CLICK, fbc: `fb.1.${NOW}.${CLICK}` }, cookie, NOW).fbc, trueFbc);
  assert.equal(applyServerClick<Record<string, unknown>>({ fbclid: CLICK }, cookie, NOW).fbc, trueFbc);
  // The browser's own, correct fbc is left exactly as sent.
  const correct = { fbclid: CLICK, fbc: `fb.1.${seen + 2000}.${CLICK}`, utm_campaign: "GCC" };
  assert.equal(applyServerClick(correct, cookie, NOW), correct);
  // A different click from the browser is never overwritten.
  const other = { fbclid: `${CLICK}9`, fbc: `fb.1.${NOW}.${CLICK}9` };
  assert.equal(applyServerClick(other, cookie, NOW), other);
  // No cookie, an expired one, or a forged one changes nothing.
  for (const bad of [undefined, `${NOW - 40 * DAY}.${CLICK}`, "1.x", `${seen}.<img src=x>`]) assert.deepEqual(applyServerClick({ a: 1 }, bad, NOW), { a: 1 });
});

test("the cookie is written by the proxy and read by both donation routes", () => {
  const proxy = read("proxy.ts");
  assert.match(proxy, /fbcShadowToSet\(req\.nextUrl\.searchParams\.get\('fbclid'\), req\.cookies\.get\(FBC_SHADOW_COOKIE\)\?\.value, trackingRefused\(req\.headers\)\)/);
  // HttpOnly is the point: a script that rewrites a cookie re-applies Safari's cap to it.
  assert.match(proxy, /response\.cookies\.set\(FBC_SHADOW_COOKIE, click, \{[^}]*httpOnly: true,[^}]*secure: true,[^}]*\}\)/);
  // Both routes hand the raw Cookie header to the sanitizer they already import; the sanitizer completes
  // the click id. (No new import in the routes: their sandboxed tests allow-list every module they load,
  // and they are also called with plain Request objects, which have no cookie jar.)
  for (const route of ["app/api/donations/route.ts", "app/api/cart/payment/route.ts"]) {
    assert.match(read(route), /sanitizeDonationAttribution\(\{[\s\S]{0,420}\}, request\.headers\.get\("cookie"\)\)/, route);
    assert.doesNotMatch(read(route), /server-click-cookie|request\.cookies\.get/, route);
  }
  // End to end through the real sanitizer, with a live (not expired) cookie.
  const live = Date.now() - 2 * DAY;
  const saved = sanitizeDonationAttribution({ utm_source: "fb", user_agent: "UA" }, `currency=USD; ala_fbc_s=${live}.${CLICK}`) as Record<string, string>;
  assert.equal(saved.fbclid, CLICK);
  assert.equal(saved.fbc, `fb.1.${live}.${CLICK}`);
  assert.equal(saved.utm_source, "fb");
  // Without the header (every other caller) nothing is added.
  assert.equal((sanitizeDonationAttribution({ utm_source: "fb" }) as Record<string, string>).fbc, undefined);
  assert.equal((sanitizeDonationAttribution({ utm_source: "fb" }, "currency=USD") as Record<string, string>).fbc, undefined);
  const sanitize = read("lib/attribution/sanitize.ts");
  assert.match(sanitize, /export function sanitizeDonationAttribution\(raw: unknown, cookieHeader\?: string \| null\)/);
  assert.match(sanitize, /raw = applyServerClick\(raw as Record<string, unknown>, fbcShadowFromCookieHeader\(cookieHeader\)\);/);
  assert.equal(FBC_SHADOW_COOKIE, "ala_fbc_s");
  assert.equal(fbcShadowFromCookieHeader(`currency=USD; ala_fbc_s=${NOW}.${CLICK}; NEXT_LOCALE=ar`), `${NOW}.${CLICK}`);
  assert.equal(fbcShadowFromCookieHeader("currency=USD; xala_fbc_s=1"), undefined);
  assert.equal(fbcShadowFromCookieHeader(null), undefined);
});

test("a paid donation whose conversions were not confirmed is sent again automatically, without flooding", () => {
  // No ledger row yet (the dispatch never ran) or an old failed one: due now.
  assert.equal(conversionRetryDue([], NOW), "due");
  assert.equal(conversionRetryDue([{ updatedAt: new Date(NOW - 45 * 60_000).toISOString(), attempts: 1 }], NOW), "due");
  // Tried within the last half hour, in either stored date form: wait.
  assert.equal(conversionRetryDue([{ updatedAt: new Date(NOW - 5 * 60_000).toISOString(), attempts: 1 }], NOW), "wait");
  assert.equal(conversionRetryDue([{ updatedAt: new Date(NOW - 5 * 60_000), attempts: 1 }], NOW), "wait");
  assert.equal(conversionRetryDue([{ updatedAt: { $date: new Date(NOW - 5 * 60_000).toISOString() }, attempts: 1 }], NOW), "wait");
  // After repeated attempts it is left for staff instead of being retried for ever.
  assert.equal(conversionRetryDue([{ updatedAt: new Date(NOW - 3 * 60 * 60_000).toISOString(), attempts: 8 }], NOW), "gave-up");

  const sweep = read("lib/tracking/resume-missing-conversions.ts");
  // Absent-or-null, not `{ field: null }`, which misses most rows on MongoDB (lib/donations/mongo-null.ts).
  assert.match(sweep, /donationFieldEmpty\("conversionEventsSentAt"\)/);
  // Meta refuses events older than 7 days; the first ten minutes belong to the normal dispatch.
  assert.match(sweep, /const LOOK_BACK_MS = 6 \* 24 \* 60 \* 60_000;/);
  assert.match(sweep, /paidAt: \{ gte: new Date\(nowMs - LOOK_BACK_MS\), lte: new Date\(nowMs - SETTLE_MS\) \}/);
  // Without `force`: only events the ledger does not already hold as SENT are sent.
  assert.match(sweep, /await sendDonationServerConversions\(id\);/);
  const sender = read("lib/tracking/donation-conversion-server.ts");
  assert.match(sender, /if \(state === "SENT"\) \{ results\.push\(\{ ok: true, event_name: eventName, event_id: id \}\); continue; \}/);
  // It rides the existing five-minute cron, so no new schedule has to be installed on the server.
  const cron = read("app/api/cron/resume-dispatches/route.ts");
  assert.match(cron, /const conversions = await resumeMissingConversions\(\)\.catch\(/);
  assert.match(read("vercel.json"), /"path": "\/api\/cron\/resume-dispatches",\s*"schedule": "\*\/5 \* \* \* \*"/);
});
