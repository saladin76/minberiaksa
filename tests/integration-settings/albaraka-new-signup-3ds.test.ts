/* eslint-disable @typescript-eslint/no-explicit-any -- Fault-injection fixtures deliberately supply partial Prisma clients and VM module exports. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as nodeCrypto from "node:crypto";
import ts from "typescript";
import * as bank from "../../lib/albaraka";
import * as mixedCart from "../../lib/donations/mixed-cart";
import { isAllowlistedNewSignup3dsTestEmail } from "../../lib/donations/albaraka-new-signup-3ds-allowlist";

/**
 * The allowlist is the single safety property this whole test feature rests
 * on: it must fail closed (off) whenever the env var is unset/empty, and it
 * must never match on anything but an exact (case-insensitive) email from
 * that list.
 */
test("the new-signup 3DS test allowlist fails closed", () => {
  const prevEnv = process.env.ALBARAKA_NEW_SUB_3DS_TEST_DONOR_EMAILS;
  try {
    delete process.env.ALBARAKA_NEW_SUB_3DS_TEST_DONOR_EMAILS;
    assert.equal(isAllowlistedNewSignup3dsTestEmail("owner@example.com"), false, "unset env disables the feature for everyone, owner included");
    process.env.ALBARAKA_NEW_SUB_3DS_TEST_DONOR_EMAILS = "";
    assert.equal(isAllowlistedNewSignup3dsTestEmail("owner@example.com"), false, "an empty env var disables the feature too");
    assert.equal(isAllowlistedNewSignup3dsTestEmail(null), false);
    assert.equal(isAllowlistedNewSignup3dsTestEmail(undefined), false);

    process.env.ALBARAKA_NEW_SUB_3DS_TEST_DONOR_EMAILS = "Owner@Example.com, second@example.com";
    assert.equal(isAllowlistedNewSignup3dsTestEmail("owner@example.com"), true, "matches case-insensitively");
    assert.equal(isAllowlistedNewSignup3dsTestEmail("OWNER@EXAMPLE.COM"), true);
    assert.equal(isAllowlistedNewSignup3dsTestEmail("  owner@example.com  "), true, "the donor's own email is trimmed the same way");
    assert.equal(isAllowlistedNewSignup3dsTestEmail("second@example.com"), true, "every comma-separated entry is honoured");
    assert.equal(isAllowlistedNewSignup3dsTestEmail("someone-else@example.com"), false, "a donor not on the list is refused");
    assert.equal(isAllowlistedNewSignup3dsTestEmail(""), false);
  } finally {
    if (prevEnv === undefined) delete process.env.ALBARAKA_NEW_SUB_3DS_TEST_DONOR_EMAILS;
    else process.env.ALBARAKA_NEW_SUB_3DS_TEST_DONOR_EMAILS = prevEnv;
  }
});

const donor = "d".repeat(24), id = "a".repeat(24), subId = "b".repeat(24);

function fixture() {
  const state: Record<string, any> = {
    session: { user: { id: donor } },
    eligible: true,
    donation: { id, donorId: donor, subscriptionId: subId, paidAt: null, status: "PAID", totalAmount: 10, currency: "USD", providerRaw: null },
    plan: { id: subId, donorId: donor, provider: "ALBARAKA", status: "ACTIVE", paymentCardId: null, frequency: "MONTHLY", amount: 10, currency: "USD", teamSupport: 0, coverFees: false, nextBillingDate: new Date("2030-01-01") },
    limited: false,
    stored: [] as Record<string, any>[],
  };
  const cfg = { merchantNo: "merchant", terminalNo: "terminal", posnetId: "posnet", encKey: "fixture", tdsUrl: "https://bank.invalid/3d", serviceUrl: "https://bank.invalid/api", useOOS: false, useJokerVadaa: false };
  const modules: Record<string, any> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init) } },
    "next-auth": { getServerSession: async () => state.session },
    "@/app/api/auth/[...nextauth]/options": { authOptions: {} },
    "@/lib/prisma": {
      prisma: {
        donation: { findFirst: async ({ where }: any) => (state.donation?.id === where.id && state.donation?.donorId === where.donorId ? state.donation : null) },
        subscription: { findFirst: async ({ where }: any) => (state.plan?.id === where.id && state.plan?.donorId === where.donorId ? state.plan : null) },
        creditCard: {
          findFirst: async () => null,
          create: async ({ data }: any) => { state.stored.push(data); return { id: "new-fixture-card" }; },
          findUnique: async ({ where }: any) => (where.id === "new-fixture-card" ? { id: "new-fixture-card", cardNumber: "encrypted", expiryDate: "12/35", cardholderName: "Fixture Donor" } : null),
        },
        subscriptionCardVerification: { create: async ({ data }: any) => { state.verificationData = data; return { id: "v".repeat(24) }; } },
      },
    },
    "@/lib/albaraka": { ...bank, albarakaConfig: () => cfg, albarakaRecurringConfig: () => cfg, isAlbarakaConfigured: () => true, isAlbarakaRecurringEnabled: () => true },
    "@/lib/card-crypto": { decryptCard: () => "4242424242424242", detectCardType: () => "visa", encryptCard: () => "encrypted-test" },
    "@/lib/payment-public-origin": { paymentPublicOrigin: () => "https://minber.test" },
    "@/lib/locales": { isValidLocale: (value: string) => ["ar", "en", "tr"].includes(value) },
    "@/lib/donations/subscription-card-verification": { cardVerificationHash: () => "hash-only", cardVerificationToken: () => "nonce-only", storedCardDigest: () => "digest-only" },
    "@/lib/donations/albaraka-new-signup-charge": { resolveAlbarakaChargeAmount: async (totalAmount: number) => ({ amount: Math.round(totalAmount * 100), currencyCode: "US" }) },
    "@/lib/donations/albaraka-new-signup-3ds-test": { isNewSignup3dsTestDonor: async () => state.eligible },
    "@/lib/donations/mixed-cart": mixedCart,
    "@/lib/security/card-attempts": { checkCardAttempt: async () => ({ ok: true }) },
    "@/lib/ai/concierge/rate-limit": { clientKey: () => "fixture", hit: () => ({ ok: !state.limited, retryAfterSeconds: 60 }) },
  };
  const mod = { exports: {} as any };
  runInNewContext(
    ts.transpileModule(readFileSync("app/api/albaraka/new-signup-3ds/initiate/route.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText,
    { module: mod, exports: mod.exports, Date, URL, Number, Buffer, console: { log() {}, warn() {}, error() {} }, require: (name: string) => { assert.ok(name in modules, "Unexpected dependency: " + name); return modules[name]; } }
  );
  const post = (patch: Record<string, any> = {}, origin = "https://minber.test") =>
    mod.exports.POST(
      new Request("https://minber.test/api/albaraka/new-signup-3ds/initiate", {
        method: "POST", headers: { "Content-Type": "application/json", origin },
        body: JSON.stringify({ donationId: id, subscriptionId: subId, locale: "ar", card: { number: "4242424242424242", expiry: "12/35", cvv: "123", holder: "Test Donor" }, ...patch }),
      })
    );
  return { state, cfg, post };
}

test("a donor not on the test allowlist gets a plain 404, whatever the request claims", async () => {
  const f = fixture();
  f.state.eligible = false;
  const response = await f.post();
  assert.equal(response.status, 404);
  assert.equal(f.state.stored.length, 0);
});

test("a signed-out request gets a plain 404 before any eligibility check", async () => {
  const f = fixture();
  f.state.session = null;
  assert.equal((await f.post()).status, 404);
});

test("only a brand-new plan's first instalment is eligible: a card already on file, the wrong frequency, Ramadan and a mixed basket are all refused", async () => {
  for (const patch of [{ paymentCardId: "f".repeat(24) }, { frequency: "RAMADAN" }, { status: "PAUSED" }, { provider: "PAYPAL" }]) {
    const f = fixture();
    Object.assign(f.state.plan, patch);
    const response = await f.post();
    assert.equal(response.status, 409, JSON.stringify(patch));
  }
  // DAILY (and FRIDAY/MONTHLY) are themselves eligible cadences.
  const daily = fixture();
  daily.state.plan.frequency = "DAILY";
  assert.equal((await daily.post()).status, 200);

  const mismatched = fixture();
  mismatched.state.donation.subscriptionId = "e".repeat(24);
  assert.equal((await mismatched.post()).status, 409);

  const mixed = fixture();
  mixed.state.donation.providerRaw = { mixedCheckout: { oneTimeDonationId: "e".repeat(24), totalAmount: 20 } };
  assert.equal((await mixed.post()).status, 409);
});

test("an eligible donor gets a signed 3DS form, and the card is stored but NOT yet linked to the subscription", async () => {
  const f = fixture();
  const response = await f.post();
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.actionUrl, f.cfg.tdsUrl);
  assert.equal(body.fields.MacNew, bank.albarakaFormMac(body.fields, f.cfg.encKey));
  assert.match(body.fields.MerchantReturnURL, /newSignupVerificationId=/);
  assert.equal(f.state.stored.length, 1, "the new card is stored");
  assert.equal(f.state.stored[0].cvc, "", "no CVC is ever persisted");
  assert.equal(f.state.verificationData.oldPaymentCardId, null, "nothing is linked to the plan before the bank confirms it");
  assert.equal(f.state.verificationData.nextBillingDate, f.state.plan.nextBillingDate, "the already-set schedule is carried through unchanged");
});

test("a missing CVC or an unreachable bank refuses before any card is stored", async () => {
  const noCvc = fixture();
  assert.equal((await noCvc.post({ card: { number: "4242424242424242", expiry: "12/35", cvv: "", holder: "x" } })).status, 400);
  assert.equal(noCvc.state.stored.length, 0);

  const limited = fixture();
  limited.state.limited = true;
  assert.equal((await limited.post()).status, 429);
  assert.equal(limited.state.stored.length, 0);
});

// ── The callback's new-signup dispatch branch ────────────────────────────────

const verificationId = "f".repeat(24), token = "n".repeat(43), newId = "a".repeat(24), subscriptionIdForCallback = "b".repeat(24);

function callbackFixture() {
  const state: Record<string, any> = {
    donation: { id: newId, accessToken: "guest-token", subscriptionId: subscriptionIdForCallback },
    verificationOk: true,
    verificationSubscriptionId: subscriptionIdForCallback,
    verificationReason: "COMPLETED",
    chargeOutcome: "PAID" as "PAID" | "FAILED" | "PENDING",
    verificationRow: { paymentCardId: "c".repeat(24), donorId: "d".repeat(24) },
    calls: { verify: 0, charge: 0, fail: 0, failReasons: [] as string[] },
  };
  const cfg = { merchantNo: "merchant", terminalNo: "terminal", posnetId: "posnet", encKey: "fixture", tdsUrl: "https://bank.invalid/3d", serviceUrl: "https://bank.invalid/api", useOOS: false, useJokerVadaa: false };
  const modules: Record<string, any> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init), redirect: (url: URL, status: number) => new Response(null, { status, headers: { location: url.toString() } }) } },
    "crypto": nodeCrypto,
    "@/lib/payment-public-origin": { paymentPublicOrigin: () => "https://minber.test" },
    "@/lib/donations/mongo-null": { donationFieldEmpty: (field: string) => ({ OR: [{ [field]: null }, { [field]: { isSet: false } }] }), donationWhereAll: (...filters: any[]) => ({ AND: filters.filter(Boolean) }) },
    "@/lib/donations/albaraka-3d-verification": { albaraka3DLinkageError: () => null },
    "@/lib/locales": { isValidLocale: (value: string) => ["ar", "en", "tr"].includes(value) },
    "@/lib/minbar/routes": { miaPath: () => "/ramadan" },
    "@/lib/prisma": { prisma: { donation: { findUnique: async ({ where }: any) => (where.id === newId ? state.donation : null) }, subscriptionCardVerification: { findUnique: async ({ where }: any) => (where.id === verificationId ? state.verificationRow : null) } } },
    "@/lib/albaraka": { ...bank, albarakaConfig: () => cfg },
    "@/lib/donations/albaraka-settlement": { settleAlbarakaDonation: async () => true, failAlbarakaDonation: async (_id: string, reason: string) => { state.calls.fail++; state.calls.failReasons.push(reason); } },
    "@/lib/donations/access-token": { withDonationToken: (path: string, accessToken: string | null) => path + (accessToken ? "?t=" + accessToken : "") },
    "@/lib/donations/subscription-card-verification": { completeSubscriptionCardVerification: async () => { state.calls.verify++; return { ok: state.verificationOk, reason: state.verificationReason, subscriptionId: state.verificationSubscriptionId }; } },
    "@/lib/donations/albaraka-new-signup-charge": { chargeFirstInstalmentAfterNewSignupVerification: async () => { state.calls.charge++; return state.chargeOutcome; } },
  };
  const mod = { exports: {} as any };
  runInNewContext(
    ts.transpileModule(readFileSync("app/api/albaraka/3d/callback/route.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText,
    { module: mod, exports: mod.exports, crypto: nodeCrypto, Buffer, URL, Date, Number, console: { log() {}, warn() {}, error() {} }, require: (name: string) => { assert.ok(name in modules, "Unexpected dependency: " + name); return modules[name]; } }
  );
  const call = (params: Record<string, string> = {}) => {
    const search = new URLSearchParams({ newSignupVerificationId: verificationId, token, donationId: newId, locale: "ar", ...params });
    return mod.exports.POST(new Request(`https://minber.test/api/albaraka/3d/callback?${search.toString()}`, { method: "POST", body: new URLSearchParams({ MdStatus: "1" }) }));
  };
  return { state, call };
}

test("new-signup callback: a confirmed authentication and an approved first charge land the donor on success, with their access token", async () => {
  const f = callbackFixture();
  const response = await f.call();
  assert.equal(response.status, 303);
  const location = new URL(response.headers.get("location")!);
  assert.match(location.pathname, new RegExp(`/success/${newId}$`));
  assert.equal(location.searchParams.get("t"), "guest-token");
  assert.equal(f.state.calls.verify, 1);
  assert.equal(f.state.calls.charge, 1);
  assert.equal(f.state.calls.fail, 0);
});

test("new-signup callback: a failed bank authentication never charges the card, and the placeholder donation is marked failed", async () => {
  const f = callbackFixture();
  f.state.verificationOk = false;
  f.state.verificationReason = "BANK_AUTHENTICATION_FAILED";
  const response = await f.call();
  assert.equal(response.status, 303);
  assert.match(response.headers.get("location") || "", /donation-failed/);
  assert.equal(f.state.calls.charge, 0, "a failed 3DS authentication must never trigger the first Sale");
  assert.equal(f.state.calls.fail, 1);
  assert.match(f.state.calls.failReasons[0], /BANK_AUTHENTICATION_FAILED/);
});

test("new-signup callback: a verification for a different plan than the donation's own is refused, even if the bank approved it, without touching that donation at all", async () => {
  const f = callbackFixture();
  f.state.verificationSubscriptionId = "different-plan-id-000000";
  const response = await f.call();
  assert.match(response.headers.get("location") || "", /donation-failed/);
  assert.equal(f.state.calls.charge, 0, "a mismatched plan must never be charged");
  // The query-string `donationId` is unauthenticated until the verification's own
  // `subscriptionId` (proven by the token hash) matches it. A mismatch here could
  // just as well be a stranger's real donation id, so neither its access token nor
  // a FAILED write may ever be produced for it  not even to report the mismatch.
  assert.equal(f.state.calls.fail, 0, "a mismatched plan must never be written to, including marking it failed");
  const location = new URL(response.headers.get("location")!);
  assert.equal(location.searchParams.get("t"), null, "no access token may leak for an unproven donation/verification pairing");
});

test("new-signup callback: an uncertain Sale outcome sends the donor to the processing page, not to success or failure", async () => {
  const f = callbackFixture();
  f.state.chargeOutcome = "PENDING";
  const response = await f.call();
  assert.match(response.headers.get("location") || "", /payment-processing\?donationId=/);
});

test("new-signup callback: a malformed verification id or token is refused before touching the database", async () => {
  const f = callbackFixture();
  const response = await f.call({ token: "too-short" });
  assert.equal(response.status, 303);
  assert.match(response.headers.get("location") || "", /donation-failed/);
  assert.equal(f.state.calls.verify, 0);
  assert.equal(f.state.calls.charge, 0);
});
