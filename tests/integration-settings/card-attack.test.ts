import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as policy from "../../lib/site-security/card-attack-policy";
import { ATTACK_HOLD_MS, attackDonorThreshold, cardAttackUntil, type CardFailure } from "../../lib/site-security/card-attack-policy";
import { hasVisitIdentifier } from "../../lib/site-security/visit-identifier";

const start = Date.parse("2026-12-24T20:23:01Z");
const fail = (donorId: string, seconds: number, extra: Partial<CardFailure> = {}): CardFailure => ({ donorId, createdAt: new Date(start + seconds * 1000), ...extra });
/** The shape of the 2026-12-24 run: 38 donors, one card each, spread over 591 seconds. */
const run = Array.from({ length: 38 }, (_, i) => fail(`bot-${i}`, Math.round((i * 591) / 37)));

test("a run shaped like 2026-12-24 raises the alarm at the sixth donor, not after the thirty-eighth", () => {
  const caughtAt = run.findIndex((row, i) => cardAttackUntil(run.slice(0, i + 1), row.createdAt.getTime(), 6) !== null);
  assert.equal(caughtAt, 5);
});

test("the alarm holds through the run and for thirty minutes after it, then lifts by itself", () => {
  const last = run.at(-1)!.createdAt.getTime();
  assert.equal(cardAttackUntil(run, last, 6), last + ATTACK_HOLD_MS);
  assert.notEqual(cardAttackUntil(run, last + ATTACK_HOLD_MS - 1, 6), null);
  assert.equal(cardAttackUntil(run, last + ATTACK_HOLD_MS, 6), null);
});

test("ordinary declines never raise it", () => {
  const now = start + 3_600_000;
  assert.equal(cardAttackUntil([], now, 6), null);
  assert.equal(cardAttackUntil(Array.from({ length: 30 }, (_, i) => fail("one-donor", i * 5)), start + 200_000, 6), null, "one donor retrying is one donor");
  assert.equal(cardAttackUntil(Array.from({ length: 5 }, (_, i) => fail(`d${i}`, i)), start + 60_000, 6), null);
  assert.equal(cardAttackUntil(Array.from({ length: 20 }, (_, i) => fail(`d${i}`, i * 90)), start + 1_800_000, 6), null, "spread out: never six inside five minutes");
});

test("a batch of refused automatic renewals is not an attack", () => {
  const renewals = Array.from({ length: 40 }, (_, i) => fail(`plan-${i}`, i, i % 2 ? { billingReason: "subscription_cycle" } : { providerTxnType: "RecurringSale" }));
  assert.equal(cardAttackUntil(renewals, start + 60_000, 6), null);
});

test("an unusable or hair-trigger threshold falls back to the default", () => {
  for (const value of [undefined, "", "abc", "0", "1", "-5", "2.5"]) assert.equal(attackDonorThreshold(value), 6, String(value));
  assert.equal(attackDonorThreshold("10"), 10);
});

test("the visit identifier: what our pages send passes, what the bot sent does not", () => {
  assert.equal(hasVisitIdentifier({ session_id: "sess_1766607781000_ab12cd34ef" }), true);
  for (const value of [undefined, null, [], {}, { user_agent: "x", client_ip: "203.0.113.4" }, { session_id: "" }, { session_id: 12345678 }]) assert.equal(hasVisitIdentifier(value), false);
});

test("both checkout routes refuse a guest card order without it, before any donor or donation is written", () => {
  for (const path of ["app/api/donations/route.ts", "app/api/cart/payment/route.ts"]) {
    const source = readFileSync(path, "utf8");
    const gate = source.search(/paymentMethod === "CARD" && !session\?\.user\?\.id && !hasVisitIdentifier\(/);
    assert.ok(gate > 0, path);
    assert.ok(gate < source.indexOf("resolveGuestDonor(", gate), path);
    assert.ok(gate < source.indexOf("donation.create(", gate), path);
  }
});

/** The real server module; `open` rows are orders still waiting on the bank's 3D page. */
async function state(failed: number, open: Array<{ moved: boolean; paid?: boolean }>, down = false) {
  const code = ts.transpileModule(readFileSync("lib/site-security/card-attack.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const loaded = { exports: {} as { cardAttackState: () => Promise<boolean | null>; cardAttackActive: () => Promise<boolean> } };
  const createdAt = new Date(Date.now() - 60_000);
  const findMany = async ({ where }: { where: { status: string } }) => {
    if (down) throw new Error("down");
    return where.status === "FAILED" ? Array.from({ length: failed }, (_, i) => ({ donorId: `f${i}`, createdAt }))
      : open.map((row, i) => ({ donorId: `o${i}`, createdAt, paidAt: row.paid ? createdAt : null, providerRaw: row.moved ? { authenticationRecovery: { from: "2D" } } : {} }));
  };
  const deps: Record<string, unknown> = { "server-only": {}, "@/lib/prisma": { prisma: { donation: { findMany }, $runCommandRaw: async () => ({ writeErrors: [{}] }) } }, "./card-attack-policy": policy };
  vm.runInNewContext(code, { module: loaded, exports: loaded.exports, require: (name: string) => deps[name], process: { env: {} }, console: { error() {} }, setTimeout, clearTimeout, Date });
  return [await loaded.exports.cardAttackState(), await loaded.exports.cardAttackActive()];
}

test("refusals moved to 3D and abandoned count as refusals; paid ones and ordinary 3D pages do not", async () => {
  assert.deepEqual(await state(3, Array(3).fill({ moved: true })), [true, true]);
  assert.deepEqual(await state(3, Array(3).fill({ moved: true, paid: true })), [false, false]);
  assert.deepEqual(await state(3, Array(9).fill({ moved: false })), [false, false]);
  assert.deepEqual(await state(0, [], true), [null, false], "a failed read is unknown, and refuses nobody");
});
