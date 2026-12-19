import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p: string) => fs.readFileSync(p, "utf8");
const routes = ["app/api/donations/route.ts", "app/api/cart/payment/route.ts"];

test("both card checkouts evaluate the guard before any donor or donation write, lazily and fail-open", () => {
  for (const p of routes) {
    const s = read(p), g = s.indexOf("checkDonationGuard(");
    assert.ok(g > 0, p + " calls the guard");
    for (const write of ["resolveGuestDonor(", ".donation.create(", ".subscription.create("]) {
      const w = s.indexOf(write, s.indexOf("export async function POST"));
      if (w > 0) assert.ok(g < w, `${p}: guard runs before ${write}`);
    }
    assert.match(s, /await import\("@\/lib\/site-security\/donation-guard"\)/, p + " loads the guard lazily");
    assert.match(s, /\.catch\(\(\) => \(\{ response: null, keys: null \}\)\)/, p + " is fail-open");
    assert.doesNotMatch(s, /^import .*donation-guard/m, p + " has no static guard import (sandboxed fixtures stay valid)");
    assert.match(s, /recordDonationGuardAttempt\(donationGuard,/, p + " records the attempt after creation");
  }
});

test("batch 2 enforces, but only for card checkouts and never at the cost of an unsure call", () => {
  const g = read("lib/site-security/donation-guard.ts");
  assert.match(g, /export const ENFORCEMENT_AVAILABLE = true;/);
  assert.match(g, /if \(ctx\.paymentMethod !== "CARD"/, "only card checkouts are evaluated");
  assert.match(g, /fail-open/);
  // The three ways through must all still return the donation, not a refusal:
  // an unconfigured secret, mode OFF, and a trusted previous donor.
  assert.match(g, /secret\(\)\.length < 20\) return PASS/, "no secret configured means no guard");
  assert.match(g, /s\.mode === "OFF"\) return PASS/, "OFF means no guard");
  assert.match(g, /isTrusted\(request, ctx\.userId\)\) return PASS/, "a verified previous donor is exempt");
  assert.match(g, /s\.mode !== "ENFORCE" \|\| !ENFORCEMENT_AVAILABLE \|\| decision\.action === "ALLOW"/, "MONITOR still only records");
});

test("a refusal tells the donor which kind it is, and when a freeze lifts", () => {
  const g = read("lib/site-security/donation-guard.ts");
  assert.match(g, /code: frozen \? "DONATION_FROZEN" : "DONATION_BLOCKED"/);
  assert.match(g, /status: 429/, "too many attempts, not a permanent refusal");
  // retryAt belongs to the freeze only: a block ends when a person releases it,
  // and a made-up time would be a lie.
  assert.match(g, /frozen && decision\.retryAt \? \{ retryAt/);
});

test("both codes reach the donor as a message, in every checkout", () => {
  for (const p of ["components/CartPaymentDialog.tsx", "components/DonationDialog.tsx"]) {
    const s = read(p);
    assert.match(s, /DONATION_FROZEN/, p + " handles a freeze");
    assert.match(s, /DONATION_BLOCKED/, p + " handles a block");
    assert.match(s, /donationFrozen|donationBlocked/, p + " shows a translated message");
  }
  const checkout = read("components/minbar/checkout/CheckoutPage.tsx");
  assert.match(checkout, /DONATION_FROZEN: "donationFrozen"/);
  assert.match(checkout, /DONATION_BLOCKED: "donationBlocked"/);
});

test("releasing a case is audited, and resets what the next attempt counts", () => {
  const r = read("app/api/admin/site-security/donation-guard/route.ts");
  assert.match(r, /requireAdminSession/, "admin only");
  assert.match(r, /\$unset: \{ phase/, "the case is cleared");
  // The marker is what makes a release mean anything: the attempts that caused the
  // freeze are still in the window, so the next try must not count them again.
  assert.match(r, /releasedAt: Date\.now\(\)/, "a release records where counting restarts");
  assert.doesNotMatch(r, /delete: GUARD_ATTEMPTS/, "attempt rows are never deleted: one row holds several keys");
  assert.match(r, /DONATION_GUARD_RELEASED/, "a release is audited");
  assert.match(r, /DONATION_GUARD_MODE_CHANGED/, "a mode change is audited");
});

test("the guard honours a release when it counts", () => {
  const g = read("lib/site-security/donation-guard.ts");
  assert.match(g, /releasedAt/, "the floor is read");
  assert.match(g, /Math\.max\(now - s\.windowMinutes \* 60_000, releasedAt\)/, "the window starts no earlier than the release");
  assert.match(g, /Math\.max\(state\.probationSince, releasedAt\)/, "probation counting respects it too");
});

test("only a verified PAID donation the browser may access issues the trusted-device mark", () => {
  const r = read("app/api/donation-guard/trust/route.ts");
  assert.match(r, /donationAccess\(id, token\)/);
  assert.match(r, /row\?\.status !== "PAID" \|\| !row\.paidAt/);
  assert.match(r, /httpOnly: true, secure: true/);
  assert.match(read("app/[locale]/success/[id]/page.tsx"), /<DonationTrustMark donationId=\{id\} token=\{token \?\? null\} \/>/);
});

test("the admin overview requires an admin session and exposes hashed keys only", () => {
  const a = read("app/api/admin/site-security/donation-guard/route.ts");
  assert.match(a, /requireAdminSession\(await getServerSession\(authOptions\)\)/);
  assert.doesNotMatch(a, /email|phone|client_ip/i);
});
