import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");
const lib = () => read("lib/site-security/turnstile-refusals.ts");

/**
 * Turnstile went live on 2026-12-20, and two days later the owner asked whether
 * it could come out: donations felt lower and the guard had grown stronger. The
 * honest answer was that nobody could tell — a refusal went back to the browser
 * as TURNSTILE_FAILED and was written down nowhere, so the question had no
 * number behind it.
 *
 * These pin the recording, not a policy: nothing here refuses anybody, and the
 * shape is the part that matters, because a bare count cannot separate one bot
 * from many donors.
 */

test("both gates record the refusal they return", () => {
  for (const route of ["app/api/donations/route.ts", "app/api/cart/payment/route.ts"]) {
    const src = read(route);
    assert.match(src, /import \{ recordTurnstileRefusal \} from "@\/lib\/site-security\/turnstile-refusals"/, route);
    // Recorded with the reason the check already distinguishes, beside the
    // refusal itself rather than in place of it.
    assert.match(src, /recordTurnstileRefusal\(\{ reason: turnstile\.reason, headers: request\.headers, currency:/, route);
    // The address is taken from the headers by the recorder, not handed in by
    // the caller: see the source-of-truth test below.
    assert.doesNotMatch(src, /recordTurnstileRefusal\(\{[^}]*\bip:/, route);
    assert.match(src, /code: "TURNSTILE_FAILED" \}, \{ status: 400 \}\)/, route);
  }
});

test("the write cannot slow or break the refusal", () => {
  const src = lib();
  // Fire-and-forget, and swallowed at both levels: a visitor is being refused
  // either way, and a failed write must not turn that into a 500.
  assert.match(src, /export function recordTurnstileRefusal\([\s\S]*?\): void \{/);
  assert.match(src, /void raw\(\{\s*insert: TURNSTILE_REFUSALS/);
  assert.match(src, /\.catch\(\(\) => \{\}\)/);
  assert.match(src, /\} catch \{/);
  // The country comes from a header the edge set; the lookup used elsewhere
  // reaches the network and has no business on a refusal path.
  assert.match(src, /function countryFromHeaders/);
  assert.doesNotMatch(src, /lookupIpGeo|resolveCountryCodeFromRequest|paymentRoutingCountry/);
});

test("a bot cannot inflate the count of distinct sources", () => {
  const src = lib();
  /* getTrackingClientIp reads the FIRST X-Forwarded-For hop, which the visitor
     writes, and prefers it over the proxy's own header. For tracking a wrong
     address is noise; here it decides whether refusals look like one bot or
     many donors, so a bot free to write it could argue for removing the check
     that is stopping it. */
  assert.doesNotMatch(src, /getTrackingClientIp\(/);
  assert.doesNotMatch(src, /import[^;]*getTrackingClientIp/);
  assert.match(src, /function sourceIp/);
  assert.match(src, /publicRoutingIp\(headers\.get\("x-real-ip"\)\)/);
  // The LAST hop is the one our own proxy appended.
  assert.match(src, /headers\.get\("x-forwarded-for"\)\?\.split\(","\)\.at\(-1\)/);
  assert.match(src, /TRACKING_TRUST_CLOUDFLARE === "true"[\s\S]{0,200}cf-connecting-ip/);
});

test("an unread count is not reported as zero", () => {
  const src = lib();
  /* This file exists because "we could not tell" was being read as a number.
     Returning zeros from the catch would have rebuilt that fault one level up:
     a failed query would read as "nobody was refused", which is the strongest
     possible argument for removing the check. */
  assert.match(src, /measured: boolean/);
  assert.match(src, /const unavailable: TurnstileRefusalSummary = \{\s*\n\s*measured: false/);
  assert.match(src, /measured: true/);
  assert.match(src, /\} catch \{[\s\S]*?return unavailable;/);
  const panel = read("app/(dashboard)/dashboard/security/DonationGuardPanel.tsx");
  assert.match(panel, /data\.turnstile\.measured \? \(/);
  assert.match(panel, /تعذّرت قراءة العدد الآن/);
});

test("a source is counted without being named", () => {
  const src = lib();
  // The guard's console states the rule for this area: hashed keys only, no
  // personal data. Telling two visitors apart does not require naming either.
  assert.match(src, /createHmac\("sha256", secret\(\)\)/);
  assert.match(src, /DONATION_ABUSE_HASH_SECRET \|\| process\.env\.NEXTAUTH_SECRET/);
  assert.doesNotMatch(src, /\bip: ip\b/);
  assert.match(src, /ipHash: ip \? hashIp\(ip\) : null/);
  // Rows expire, like the guard's own events.
  assert.match(src, /expiresAt: now \+ RETAIN_MS/);
});

test("the summary answers the keep-or-remove question, not just the count", () => {
  const src = lib();
  // Distinct sources is the figure that separates one bot from many donors, so
  // it is counted rather than guessed from the total.
  assert.match(src, /\$group: \{ _id: "\$ipHash" \} \}/);
  assert.match(src, /\$count: "n"/);
  assert.match(src, /byReason: \{ missing_token: number; invalid_token: number \}/);
  // A slow or absent collection must not empty the whole console panel.
  assert.match(src, /\} catch \{[\s\S]*?return unavailable;/);
});

test("the console shows it beside the guard", () => {
  const route = read("app/api/admin/site-security/donation-guard/route.ts");
  assert.match(route, /turnstileRefusalSummary\(7\)/);
  assert.match(route, /^\s+turnstile,$/m);
  const panel = read("app/(dashboard)/dashboard/security/DonationGuardPanel.tsx");
  // Both numbers, because either alone is misleading.
  assert.match(panel, /data\.turnstile\.total\.toLocaleString/);
  assert.match(panel, /data\.turnstile\.sources\.toLocaleString/);
  // Optional on the type, so a console built against an older payload still renders.
  assert.match(panel, /turnstile\?: \{/);
});
