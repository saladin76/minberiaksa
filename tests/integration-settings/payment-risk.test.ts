import test from "node:test";
import assert from "node:assert/strict";
import { countLookalikes, riskReasons, type PaymentRiskSignals } from "../../lib/site-security/payment-risk-policy";
import { issueCheckoutPass, PASS_MAX_AGE_MS, PASS_MIN_AGE_MS, readCheckoutPass } from "../../lib/site-security/checkout-pass";

const clean: PaymentRiskSignals = { provenAccount: false, provenBrowser: false, signedIn: false, attack: false, robotCheckPassed: true, checkoutPass: true, familiarCountry: true, lookalikes: 0, recentDecline: false };

test("a new guest with every signal clean pays in 2D; each missing signal alone is enough for 3D", () => {
  assert.deepEqual(riskReasons(clean), []);
  for (const [change, reason] of [
    [{ attack: true }, "attack"], [{ robotCheckPassed: false }, "robot_check"], [{ checkoutPass: false }, "checkout_pass"],
    [{ familiarCountry: false }, "unfamiliar_country"], [{ lookalikes: 3 }, "lookalikes"], [{ recentDecline: true }, "recent_decline"],
  ] as const) assert.deepEqual(riskReasons({ ...clean, ...change }), [reason]);
  assert.deepEqual(riskReasons({ ...clean, lookalikes: 2 }), []);
});

test("a donor who has paid before stays in 2D from anywhere, except after a refusal; a copied browser mark does not survive an attack", () => {
  const odd = { ...clean, familiarCountry: false, robotCheckPassed: false, checkoutPass: false, lookalikes: 9 };
  assert.deepEqual(riskReasons({ ...odd, provenAccount: true, signedIn: true, attack: true }), []);
  assert.deepEqual(riskReasons({ ...clean, provenAccount: true, recentDecline: true }), ["recent_decline"]);
  assert.deepEqual(riskReasons({ ...odd, provenBrowser: true }), []);
  assert.deepEqual(riskReasons({ ...odd, provenBrowser: true, attack: true }), ["attack"]);
});

test("a signed-in donor is not asked for the guest form's signals, but the others still count", () => {
  assert.deepEqual(riskReasons({ ...clean, signedIn: true, robotCheckPassed: false, checkoutPass: false }), []);
  assert.deepEqual(riskReasons({ ...clean, signedIn: true, familiarCountry: false }), ["unfamiliar_country"]);
});

test("lookalikes are other donors, unpaid, on an identical browser", () => {
  const order = { donorId: "me", totalAmount: 100, currency: "USD", attribution: { user_agent: "UA-1" } };
  const row = (donorId: string, agent = "UA-1", paidAt: Date | null = null) => ({ donorId, paidAt, attribution: { user_agent: agent } });
  assert.equal(countLookalikes(order, [row("a"), row("b"), row("b"), row("c")]), 3);
  assert.equal(countLookalikes(order, [row("me"), row("a", "UA-2"), row("b", "UA-1", new Date())]), 0);
});

test("the checkout pass: genuine, old enough, not stale, not altered", () => {
  const secret = "test-secret-long-enough-for-hmac", now = 1766610000000, pass = issueCheckoutPass(now, secret);
  assert.match(readCheckoutPass(pass, now + PASS_MIN_AGE_MS, secret)!, /^[a-f0-9]{32}$/);
  assert.equal(readCheckoutPass(pass, now + PASS_MIN_AGE_MS - 1, secret), null, "nobody types a card that fast");
  assert.equal(readCheckoutPass(pass, now + PASS_MAX_AGE_MS + 1, secret), null);
  assert.equal(readCheckoutPass(pass, now + 60_000, "another-secret-long-enough-here"), null);
  assert.equal(readCheckoutPass(pass.replace(String(now), String(now - 5000)), now + 60_000, secret), null);
  for (const value of [null, undefined, 5, "", "a.b.c", "x".repeat(500)]) assert.equal(readCheckoutPass(value, now, secret), null);
});
