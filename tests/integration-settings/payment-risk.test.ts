import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as policy from "../../lib/site-security/payment-risk-policy";
import * as passes from "../../lib/site-security/checkout-pass";
import * as trust from "../../lib/site-security/donation-trust";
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

type Risk = { paymentRisk: (request: unknown, order: unknown, userId: string | null) => Promise<string[]>; recordCheckoutSignals: (id: string, input: unknown) => Promise<void> };
/** The real server module over an in-memory store. */
function load(options: { attack?: boolean | null; paidFromCountry?: number; dbDown?: boolean } = {}): Risk {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  const table = (name: string) => store.get(name) ?? store.set(name, new Map()).get(name)!;
  const code = ts.transpileModule(readFileSync("lib/site-security/payment-risk.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const loaded = { exports: {} as Risk };
  const prisma = {
    $runCommandRaw: async (cmd: Record<string, any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (options.dbDown) throw new Error("down");
      if (cmd.insert) { const doc = cmd.documents[0]; if (table(cmd.insert).has(doc._id)) return { n: 0, writeErrors: [{ code: 11000 }] }; table(cmd.insert).set(doc._id, doc); return { n: 1 }; }
      if (cmd.update) { const u = cmd.updates[0]; table(cmd.update).set(u.q._id, u.u.$set); return { n: 1 }; }
      if (cmd.find) { const row = table(cmd.find).get(cmd.filter._id); return { cursor: { firstBatch: row ? [row] : [] } }; }
      return {};
    },
    donation: { findFirst: async () => null, findMany: async ({ where }: { where: Record<string, unknown> }) => "donorCountryCode" in where ? Array.from({ length: options.paidFromCountry ?? 3 }, () => ({ id: "x" })) : [] },
  };
  const deps: Record<string, unknown> = { "server-only": {}, "@/lib/prisma": { prisma }, "@/lib/donations/payment-routing-country": { paymentRoutingCountry: async () => "TR" },
    "./card-attack": { cardAttackState: async () => options.attack === undefined ? false : options.attack }, "./checkout-pass": passes, "./donation-trust": trust, "./payment-risk-policy": policy };
  vm.runInNewContext(code, { module: loaded, exports: loaded.exports, require: (name: string) => deps[name], process: { env: { NEXTAUTH_SECRET: secretKey } }, console: { error() {} }, setTimeout, clearTimeout, Date, Math: { ...Math, random: () => 1 } });
  return loaded.exports;
}
const secretKey = "test-secret-long-enough-for-hmac";
const guest = { cookies: { get: () => undefined }, headers: new Headers() };
const orderFor = (id: string) => ({ id, donorId: "d", totalAmount: 100, currency: "USD", attribution: { user_agent: "UA" } });

test("end to end: a verified guest pays in 2D, and the same pass cannot serve a second order", async () => {
  const risk = load(), checkoutPass = passes.issueCheckoutPass(Date.now() - 10_000, secretKey);
  await risk.recordCheckoutSignals("one", { robotCheckPassed: true, checkoutPass });
  await risk.recordCheckoutSignals("two", { robotCheckPassed: true, checkoutPass });
  assert.equal((await risk.paymentRisk(guest, orderFor("one"), null)).join(), "");
  assert.equal((await risk.paymentRisk(guest, orderFor("two"), null)).join(), "checkout_pass");
  assert.equal((await risk.paymentRisk(guest, orderFor("never-recorded"), null)).join(), "robot_check,checkout_pass");
});

test("anything the check could not find out means 3D: an unknown alarm state, a database that is down, a new country", async () => {
  assert.equal((await load({ attack: null }).paymentRisk(guest, orderFor("one"), "user")).join(), "check_failed");
  assert.equal((await load({ dbDown: true }).paymentRisk(guest, orderFor("one"), "user")).join(), "check_failed");
  assert.equal((await load({ paidFromCountry: 2 }).paymentRisk(guest, orderFor("one"), "user")).join(), "unfamiliar_country");
  assert.equal((await load({ attack: true }).paymentRisk(guest, orderFor("one"), "user")).join(), "attack");
});
