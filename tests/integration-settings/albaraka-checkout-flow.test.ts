import * as mixedCart from "../../lib/donations/mixed-cart";
import { frozenPaymentRoute } from "../../lib/donations/payment-routing";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import crypto from "node:crypto";
import ts from "typescript";
import { convertAmountInCurrencyToTry, convertAmountInCurrencyToUsd } from "../../lib/exchange/convert";
import * as bank from "../../lib/albaraka";
import * as nulls from "../../lib/donations/mongo-null";
import { albarakaCheckoutMode, isMixedRecurringCheckout } from "../../lib/donations/albaraka-checkout-mode";
import { albaraka3DLinkageError } from "../../lib/donations/albaraka-3d-verification";
import { bankRequestsAuthentication } from "../../lib/donations/authentication-recovery";
import { paymentPublicOrigin } from "../../lib/payment-public-origin";
import { miaPath } from "../../lib/minbar/routes";

const id = "111111111111111111111111", order = "0123456789ABCDEF0123";
const cfg: bank.AlbarakaConfig = { merchantNo: "900000001", terminalNo: "90000002", posnetId: "900000003", encKey: "test-key-never-live", tdsUrl: "https://bank.invalid/3d", serviceUrl: "https://bank.invalid/api", useOOS: false, useJokerVadaa: false };
const twoCfg = { ...cfg, terminalNo: "90000004" };
const pan = "4242424242424242";

function matches(row: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === "AND") return (condition as Record<string, unknown>[]).every(item => matches(row, item));
    if (key === "OR") return (condition as Record<string, unknown>[]).some(item => matches(row, item));
    const value = row[key];
    if (condition && typeof condition === "object") return Object.entries(condition).every(([operation, target]) => operation === "not" ? value !== target : operation === "notIn" ? !(target as unknown[]).includes(value) : operation === "isSet" ? (value !== undefined) === target : value === target);
    return value === condition;
  });
}

function fixture(options: { cardVerification?: boolean; fresh?: boolean; recurring?: boolean; mixed?: boolean; newCard?: boolean; unavailable3D?: boolean; risk?: string[] | "throw"; frequency?: string; currency?: string; totalAmount?: number; outcome?: "approved" | "declined" | "transport" | "throw" | "authentication"; inquiry?: "approved" | "absent" | "unknown"; gate?: Promise<void>; settlementFails?: boolean } = {}) {
  const state: Record<string, unknown> = {
    id, donorId: "222222222222222222222222", status: "PAID", paidAt: null, accessToken: "test-guest-token",
    currency: options.currency ?? "USD", totalAmount: options.totalAmount ?? 25, locale: "ar", provider: "ALBARAKA",
    providerOrderId: options.fresh ? null : order, providerTxnResult: options.fresh ? null : "Processing",
    providerRaw: options.fresh ? null : { albarakaRequest: { orderId: order, amount: 125000, currencyCode: "TL", transactionType: "Sale", mode: "3D" } },
    attribution: options.mixed ? { one_time_principal: 10, recurring_principal: 5 } : null,
    subscription: options.recurring ? { id: "333333333333333333333333", provider: "ALBARAKA", frequency: options.frequency ?? "DAILY", paymentCardId: options.newCard ? null : "444444444444444444444444" } : null,
  };
  const calls = { riskChecks: 0, rateReads: 0, cardVerifications: 0, sales: 0, mutations: 0, settles: 0, failures: 0, failureCode: "", cards: 0, storedCards: [] as Record<string, unknown>[], saleBodies: [] as Record<string, unknown>[], terminals: [] as string[] };
  const prisma = {
    donation: {
      async findUnique() { return structuredClone(state); },
      async updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }) {
        if (!matches(state, args.where)) return { count: 0 };
        calls.mutations++; Object.assign(state, structuredClone(args.data)); return { count: 1 };
      },
    },
    globalSettings: { async findFirst() { return { mainGateway: "ALBARAKA" }; } },
    creditCard: { async create({ data }: { data: Record<string, unknown> }) { calls.cards++; if (!options.newCard) throw new Error("unexpected card storage"); calls.storedCards.push(data); return { id: "new-fixture-card" }; } },
    subscription: { async update({ data }: { data: Record<string, unknown> }) { if (!options.newCard) throw new Error("unexpected plan mutation"); Object.assign(state.subscription as object, data); return state.subscription; } },
  };
  const bankAdapter = {
    ...bank, albarakaConfig: () => options.unavailable3D ? { ...cfg, terminalNo: "" } : cfg, albaraka2DConfig: () => twoCfg,
    albarakaChargeCurrency: () => "TRY", isAlbarakaRecurringEnabled: () => true,
    async albarakaService(_operation: string, body: Record<string, unknown>, settings: { config: bank.AlbarakaConfig }) {
      calls.sales++; calls.saleBodies.push(body); calls.terminals.push(settings.config.terminalNo);
      if (options.gate) await options.gate;
      if (options.outcome === "throw") throw new Error("simulated lost bank response");
      if (options.outcome === "transport") return { TransportFailure: true, ServiceResponseData: { ResponseCode: "TRANSPORT", ResponseDescription: "Unreadable" } };
      if (options.outcome === "declined") return { ServiceResponseData: { ResponseCode: "59", ResponseDescription: "Fraud Şüphesi" } };
      if (options.outcome === "authentication") return { ServiceResponseData: { ResponseCode: "888", ResponseDescription: "AUTHENTICATION_ATTEMPT" } };
      return { ServiceResponseData: { ResponseCode: "00", ResponseDescription: "Approved" }, AuthCode: "TEST-AUTH" };
    },
    async albarakaInquireSale() { if (options.inquiry) return options.inquiry === "approved" ? { state: "approved", authCode: "RECOVERED", raw: { ServiceResponseData: { ResponseCode: "00" } } } : { state: options.inquiry, raw: null }; throw new Error("unexpected inquiry"); },
    async albarakaReverseSale() { throw new Error("unexpected reverse"); },
  };
  const modules: Record<string, unknown> = {
    "@/lib/donations/payment-routing": { frozenPaymentRoute },
    "@/lib/donations/mixed-cart": mixedCart,
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init), redirect: (url: URL, status: number) => new Response(null, { status, headers: { location: url.toString() } }) } },
    "next-auth": { getServerSession: async () => null },
    "@/app/api/auth/[...nextauth]/options": { authOptions: {} },
    "@prisma/client": { Prisma: {} }, "@/lib/prisma": { prisma }, crypto,
    "@/lib/albaraka": bankAdapter,
    "@/lib/donations/mongo-null": nulls,
    "@/lib/donations/albaraka-checkout-mode": { albarakaCheckoutMode, isMixedRecurringCheckout },
    "@/lib/donations/authentication-recovery": { bankRequestsAuthentication },
    "@/lib/payment-public-origin": { paymentPublicOrigin },
    "@/lib/donations/albaraka-3d-verification": { albaraka3DLinkageError },
    "@/lib/donations/subscription-card-verification": { completeSubscriptionCardVerification: async () => { if (options.cardVerification === undefined) throw new Error("Donation callback must not verify a replacement card"); calls.cardVerifications++; return {ok: options.cardVerification, subscriptionId: "3".repeat(24)}; } },
    "@/lib/locales": { isValidLocale: (locale: string) => ["ar", "en", "tr"].includes(locale) },
    "@/lib/minbar/routes": { miaPath },
    "@/lib/donations/access-token": { withDonationToken: (path: string, token: string | null) => path + (token ? "?t=" + token : "") },
    "@/lib/payment-gateway": { parseMainGateway: (value: string) => value },
    "@/lib/site-security/payment-risk": { paymentRisk: async () => { calls.riskChecks++; if (options.risk === "throw") throw new Error("down"); return options.risk ?? []; } },
    "@/lib/security/card-attempts": { checkCardAttempt: async () => ({ ok: true }) },
    "@/lib/exchange/convert": { normalizeCurrencyCode: (currency: string) => currency },
    "@/lib/exchange/rates-service": { getUsdBaseRatesForServer: async () => { calls.rateReads++; return {USD:1,TRY:50}; }, convertAmountInCurrencyToTry, convertAmountInCurrencyToUsd },
    "@/lib/card-crypto": { encryptCard: () => "encrypted-test", decryptCard: () => pan, detectCardType: () => "visa" },
    "@/lib/donations/albaraka-settlement": {
      async settleAlbarakaDonation() { calls.settles++; if (options.settlementFails) throw new Error("simulated database failure"); state.paidAt = new Date(); state.providerTxnResult = "Success"; return true; },
      async failAlbarakaDonation(_id: string, _reason: string, _extra: unknown, _orderId: string, code?: string) { calls.failures++; calls.failureCode = code || ""; state.status = "FAILED"; state.providerTxnResult = "Failed"; },
    },
    // The test-only new-signup 3DS branch (see albaraka-new-signup-3ds.test.ts)
    // dispatches here only for a `newSignupVerificationId` callback, which no
    // test in this file sends  so a call would itself be a bug.
    "@/lib/donations/albaraka-new-signup-charge": {
      async chargeFirstInstalmentAfterNewSignupVerification() { throw new Error("unexpected new-signup first charge"); },
    },
  };
  function load(name: "initiate" | "callback") {
    const source = readFileSync(`app/api/albaraka/3d/${name}/route.ts`, "utf8");
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const loadedModule = { exports: {} };
    runInNewContext(compiled, { require: (key: string) => { if (!(key in modules)) throw new Error("Unexpected dependency: " + key); return modules[key]; }, module: loadedModule, exports: loadedModule.exports, process: { env: { APP_URL: "https://minber.test" } }, Buffer, URL, Date, Number, console: { log() {}, warn() {}, error() {} } });
    return (loadedModule.exports as { POST: (request: Request) => Promise<Response> }).POST;
  }
  const raw = (patch: Record<string, string> = {}) => {
    const values: Record<string, string> = { TranType: "Sale", OrderId: order, MerchantId: cfg.merchantNo, Amount: "125000", Currency: "TL", MdStatus: "1", SecureTransactionId: "test-secure-transaction", CAVV: "test-cavv", ECI: "05", MD: "test-md", ...patch };
    values.MacNew = bank.albarakaResponseMac(values, cfg.encKey); return values;
  };
  const callback = (values = raw()) => load("callback")(new Request(`https://minber.test/api/albaraka/3d/callback?donationId=${id}&locale=ar`, { method: "POST", body: new URLSearchParams(values) }));
  const initiate = (mode?: unknown) => load("initiate")(new Request("https://minber.test/api/albaraka/3d/initiate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ donationId: id, locale: "ar", ...(mode === undefined ? {} : { securityMode: mode }), card: { number: pan, expiry: "12/35", cvv: "123", holder: "Test Donor" } }) }));
  const cardCallback = (token = "n".repeat(43)) => load("callback")(new Request(`https://minber.test/api/albaraka/3d/callback?cardVerificationId=${"b".repeat(24)}&token=${token}&donationId=${id}&locale=tr`, { method: "POST", body: new URLSearchParams(raw()) }));
  return { state, calls, raw, callback, initiate, cardCallback };
}

test("AUTHENTICATION_ATTEMPT upgrades a donor-present 2D attempt only after confirmed no-sale, without another capture", async () => {
  const f = fixture({ fresh: true, outcome: "authentication", inquiry: "absent" });
  const response = await f.initiate("2D"), body = await response.json();
  assert.equal(response.status, 200); assert.equal(body.verificationUpgraded, true);
  assert.equal(body.actionUrl, cfg.tdsUrl); assert.match(body.fields.OrderId, /^[A-F0-9]{20}$/);
  assert.equal(body.fields.MacNew, bank.albarakaFormMac(body.fields, cfg.encKey));
  assert.equal(f.calls.sales, 1); assert.equal(f.calls.settles, 0); assert.equal(f.calls.failures, 0);
  assert.equal((f.state.providerRaw as { albarakaRequest: { mode: string } }).albarakaRequest.mode, "3D");
  assert.ok(!JSON.stringify(f.state.providerRaw).includes(pan));
});
test("an authentication response already collected by the bank settles the first sale and never launches another payment", async () => {
  const f = fixture({ fresh: true, outcome: "authentication", inquiry: "approved" });
  const body = await (await f.initiate("2D")).json();
  assert.equal(body.paid, true); assert.equal(body.verificationUpgraded, undefined);
  assert.equal(f.calls.sales, 1); assert.equal(f.calls.settles, 1); assert.equal(f.calls.failures, 0);
});
test("an unknown authentication inquiry stays pending, without a decline, reversal or second sale", async () => {
  const f = fixture({ fresh: true, outcome: "authentication", inquiry: "unknown" });
  const body = await (await f.initiate("2D")).json();
  assert.equal(body.verificationUpgraded, undefined); assert.equal(body.paid, false);
  assert.equal(f.state.providerTxnResult, "PendingConfirmation"); assert.equal(f.state.status, "PAID");
  assert.equal(f.calls.sales, 1); assert.equal(f.calls.settles, 0); assert.equal(f.calls.failures, 0);
});

// 2026-12-13: one-time donations now default to 3D Secure (owner decision)
// an omitted securityMode behaves exactly like an explicit "3D" request.
// See albaraka-checkout-mode.ts; "2D" below is now the explicit opt-out only.
for (const mode of [undefined, "3D"]) test(`one-time 3D initiation returns a signed bank form without a Sale or storing card data (${String(mode)})`, async () => {
  const f = fixture({ fresh: true }); const response = await f.initiate(mode); const form = await response.json();
  assert.equal(response.status, 200); assert.equal(form.actionUrl, cfg.tdsUrl);
  assert.match(form.fields.OrderId, /^[A-F0-9]{20}$/);
  assert.equal(form.fields.Amount, "125000"); assert.equal(form.fields.CurrencyCode, "TL");
  assert.equal(form.fields.TerminalNo, cfg.terminalNo); assert.equal(form.fields.CardNo, pan);
  assert.equal(form.fields.MacNew, bank.albarakaFormMac(form.fields, cfg.encKey));
  assert.equal(f.calls.sales, 0); assert.equal(f.calls.cards, 0); assert.equal(f.calls.settles, 0);
  assert.ok(!JSON.stringify(f.state).includes(pan)); assert.equal(response.headers.get("cache-control"), "no-store");
});

test("2D initiation (explicit opt-out) preserves the existing terminal, sale contract and settlement", async () => {
  const f = fixture({ fresh: true }); const response = await f.initiate("2D"); const result = await response.json();
  assert.equal(result.method, "GET", "settled 2D checkout navigates to the local result with GET");
  assert.deepEqual((f.state.providerRaw as unknown as { cardSummary: unknown }).cardSummary, { last4: "4242", brand: "visa" });
  assert.equal(response.status, 200); assert.match(result.actionUrl, /\/api\/albaraka\/2d\/result/);
  assert.equal(f.calls.sales, 1); assert.equal(f.calls.settles, 1); assert.equal(f.calls.terminals[0], twoCfg.terminalNo);
  const body = f.calls.saleBodies[0]; assert.match(String(body.OrderId), /^[A-F0-9]{24}$/);
  assert.equal(body.IsTDSecureMerchant, "N"); assert.equal(body.IsMailOrder, "N"); assert.equal(body.ThreeDSecureData, null);
  assert.equal(body.MACParams, bank.ALBARAKA_NON_SECURE_MAC_PARAMS); assert.equal(body.CurrencyCode, "TL"); assert.equal(String(body.Amount), "125000");
});

for (const mode of [undefined, "2D"]) test(`an ordinary donor's plan starts in 2D (client sent ${String(mode)})`, async () => {
  const f = fixture({ fresh: true, recurring: true }); const body = await (await f.initiate(mode)).json();
  assert.equal(body.paid, true); assert.equal(f.calls.sales, 1); assert.equal(f.calls.terminals[0], twoCfg.terminalNo);
  assert.deepEqual((f.state.providerRaw as { albarakaRequest: { riskReasons: string[] } }).albarakaRequest.riskReasons, []);
});

for (const [name, options, mode] of [
  ["a suspicious order", { risk: ["unfamiliar_country"] }, undefined],
  ["a failed risk check", { risk: "throw" }, "2D"],
  ["a page that asks for 3D itself", {}, "3D"],
  ["a Ramadan plan", { frequency: "RAMADAN" }, "2D"],
] as const) test(`a plan's first payment goes to the bank's 3D page and is not charged before it: ${name}`, async () => {
  const f = fixture({ fresh: true, recurring: true, ...options, risk: "risk" in options ? options.risk as string[] | "throw" : undefined });
  const form = await (await f.initiate(mode)).json();
  assert.equal(form.actionUrl, cfg.tdsUrl); assert.equal(form.fields.MacNew, bank.albarakaFormMac(form.fields, cfg.encKey));
  assert.equal(f.calls.sales, 0); assert.equal(f.calls.settles, 0);
});

test("a guest's one-time 2D choice stands when nothing is suspicious, and moves to 3D otherwise", async () => {
  const calm = fixture({ fresh: true }); await calm.initiate("2D"); assert.equal(calm.calls.sales, 1);
  for (const risk of [["attack"], "throw"] as const) {
    const f = fixture({ fresh: true, risk: risk as string[] | "throw" }); const form = await (await f.initiate("2D")).json();
    assert.equal(form.actionUrl, cfg.tdsUrl); assert.equal(f.calls.sales, 0);
  }
  const noSecure = fixture({ fresh: true, risk: ["attack"], unavailable3D: true }); await noSecure.initiate("2D");
  assert.equal(noSecure.calls.sales, 1, "without a 3D terminal the donation still goes through");
  const secure = fixture({ fresh: true }); await secure.initiate("3D"); assert.equal(secure.calls.riskChecks, 0, "3D needs no check");
});

test("an invalid mode is rejected before claims or provider calls", async () => {
  const f = fixture({ fresh: true }); assert.equal((await f.initiate("invalid")).status, 400);
  assert.equal(f.calls.sales, 0); assert.equal(f.calls.mutations, 0);
});

test("a valid 3D callback captures once and a paid replay is read-only", async () => {
  const f = fixture(); const response = await f.callback();
  assert.equal(response.status, 303); assert.match(response.headers.get("location") || "", /\/success\//);
  assert.equal(f.calls.sales, 1); assert.equal(f.calls.settles, 1); assert.equal(f.calls.failures, 0);
  assert.equal(f.calls.saleBodies[0].IsTDSecureMerchant, "Y"); assert.equal(f.calls.terminals[0], cfg.terminalNo);
  await f.callback(); assert.equal(f.calls.sales, 1); assert.equal(f.calls.settles, 1);
});

test("two concurrent authentic callbacks can reach Sale only once", async () => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const f = fixture({ gate }); const first = f.callback(), second = f.callback();
  await second; assert.equal(f.calls.sales, 1); assert.equal(f.calls.settles, 0);
  release(); await first; assert.equal(f.calls.sales, 1); assert.equal(f.calls.settles, 1);
});

test("invalid signatures or mismatched signed payment data never mutate, fail, capture, or disclose a token", async () => {
  for (const patch of ([{ TranType: "Auth" }, { Amount: "1" }, { Currency: "US" }, { MerchantId: "different" }, { OrderId: "" }, { OrderId: "F".repeat(20) }] as Record<string, string>[])) {
    const f = fixture(); const response = await f.callback(f.raw(patch));
    assert.equal(f.calls.sales, 0); assert.equal(f.calls.mutations, 0); assert.equal(f.calls.failures, 0);
    assert.ok(!(response.headers.get("location") || "").includes("test-guest-token"));
  }
  const f = fixture(); const response = await f.callback({ ...f.raw(), MacNew: "invalid" });
  assert.equal(f.calls.mutations, 0); assert.equal(f.calls.sales, 0); assert.equal(f.calls.failures, 0);
  assert.ok(!(response.headers.get("location") || "").includes("test-guest-token"));
});

test("a 2D request snapshot cannot be captured through the 3D callback", async () => {
  const f = fixture(); (f.state.providerRaw as { albarakaRequest: { mode: string } }).albarakaRequest.mode = "2D";
  await f.callback(); assert.equal(f.calls.sales, 0); assert.equal(f.calls.mutations, 0);
});

test("failed authentication never captures or silently downgrades and replays do not fail twice", async () => {
  const f = fixture(); await f.callback(f.raw({ MdStatus: "0" })); await f.callback(f.raw({ MdStatus: "0" }));
  assert.equal(f.calls.sales, 0); assert.equal(f.calls.failures, 1); assert.equal(f.state.status, "FAILED");
});

for (const outcome of ["throw", "transport"] as const) test(`uncertain 3D capture holds for confirmation instead of failing or recapturing (${outcome})`, async () => {
  const f = fixture({ outcome }); const response = await f.callback();
  assert.equal(f.calls.sales, 1); assert.equal(f.calls.failures, 0); assert.equal(f.state.paidAt, null);
  assert.equal(f.state.providerTxnResult, "Capturing3D"); assert.match(response.headers.get("location") || "", /\/payment-processing\?donationId=/);
  await f.callback(); assert.equal(f.calls.sales, 1);
});

test("a recorded bank decline retains code59 without successful settlement", async () => {
  const f = fixture({ outcome: "declined" }); const response = await f.callback();
  assert.equal(f.calls.sales, 1); assert.equal(f.calls.failures, 1); assert.equal(f.calls.failureCode, "59");
  assert.equal(f.calls.settles, 0); assert.match(response.headers.get("location") || "", /donation-failed/);
});

test("a database failure after bank approval cannot mark the payment declined or recapture", async () => {
  const f = fixture({ settlementFails: true }); await f.callback(); await f.callback();
  assert.equal(f.calls.sales, 1); assert.equal(f.calls.failures, 0); assert.equal(f.state.paidAt, null); assert.equal(f.state.providerTxnResult, "Capturing3D");
});

test("one Turkish lira remains 100 minor units and uses the same safe result handoff", async () => {
  const f = fixture({ fresh: true, currency: "TRY", totalAmount: 1 });
  const response = await f.initiate("2D"); const result = await response.json();
  assert.equal(response.status, 200); assert.equal(result.method, "GET");
  assert.equal(String(f.calls.saleBodies[0].Amount), "100"); assert.equal(f.calls.saleBodies[0].CurrencyCode, "TL");
});

for (const verified of [true, false]) test(`replacement card callback (${verified}) never falls through to a Sale or donation mutation`, async () => {
 const f = fixture({cardVerification: verified});const response = await f.cardCallback();assert.equal(response.status,303);const target=new URL(response.headers.get("location")!);assert.equal(target.pathname,"/tr/profile");assert.equal(target.searchParams.get("cardUpdate"),verified?"success":"failed");assert.equal(target.searchParams.has("verificationId"),verified);assert.equal(f.calls.cardVerifications,1);assert.equal(f.calls.sales+f.calls.mutations+f.calls.settles,0);
});
test("malformed card authentication nonce never falls through to a valid donation ID", async()=>{
 const f=fixture({cardVerification:true});const response=await f.cardCallback("invalid");assert.equal(new URL(response.headers.get("location")!).searchParams.get("cardUpdate"),"failed");assert.equal(f.calls.cardVerifications+f.calls.sales+f.calls.mutations,0);
});

test("a mixed lira checkout authenticates once, stores the card without a CVC, and captures only after the bank's answer", async () => {
  const f = fixture({ fresh: true, recurring: true, mixed: true, newCard: true, currency: "TRY", totalAmount: 15, risk: ["lookalikes"] });
  const response = await f.initiate("2D"), form = await response.json();
  assert.equal(response.status, 200); assert.equal(form.actionUrl, cfg.tdsUrl);
  assert.equal(f.calls.sales, 0); assert.equal(f.calls.cards, 1); assert.equal(f.calls.storedCards[0].cvc, "");
  assert.equal((f.state.subscription as { paymentCardId: string }).paymentCardId, "new-fixture-card");
  const snapshot = (f.state.providerRaw as { albarakaRequest: { mode: string; amount: number } }).albarakaRequest;
  assert.equal(snapshot.mode, "3D"); assert.equal(snapshot.amount, 1500);
  await f.callback(f.raw({ OrderId: form.fields.OrderId, Amount: "1500" }));
  assert.equal(f.calls.sales, 1); assert.equal(f.calls.settles, 1); assert.equal(f.calls.terminals[0], cfg.terminalNo);
  assert.equal((await f.initiate("2D")).status, 400); assert.equal(f.calls.sales, 1);
});

test("a suspicious plan is refused, never charged in 2D, when the 3D terminal is missing", async () => {
  const f = fixture({ fresh: true, recurring: true, unavailable3D: true, risk: ["attack"] });
  assert.equal((await f.initiate("2D")).status, 503); assert.equal(f.calls.sales, 0); assert.equal(f.calls.mutations, 0);
});

test("TRY checkout avoids waiting for exchange rates when no currency conversion is needed", async () => {
  const f = fixture({ fresh: true, currency: "TRY", totalAmount: 4 });
  const response = await f.initiate("2D");
  assert.equal(response.status, 200);
  assert.equal(f.calls.rateReads, 0);
  assert.equal(f.calls.sales, 1);
  assert.equal(f.calls.settles, 1);
});

for (const outcome of ["authentication", "declined"] as const) test(`a plan started in 2D moves to 3D once when the bank wants authentication (${outcome})`, async () => {
  const f = fixture({ fresh: true, recurring: true, outcome, inquiry: "absent" });
  const body = await (await f.initiate()).json();
  assert.equal(body.verificationUpgraded, true); assert.equal(body.actionUrl, cfg.tdsUrl);
  assert.equal(f.calls.sales, 1); assert.equal(f.calls.failures, 0); assert.equal(f.calls.settles, 0);
  const already = fixture({ fresh: true, recurring: true, outcome, inquiry: "approved" });
  assert.equal((await (await already.initiate()).json()).paid, true); assert.equal(already.calls.sales, 1);
});
