import { decideNewCardRoute, frozenPaymentRoute } from "../../lib/donations/payment-routing";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as crypto from "node:crypto";
import vm from "node:vm";
import ts from "typescript";
import { bankRequestsAuthentication } from "../../lib/donations/authentication-recovery";
import * as mixed from "../../lib/donations/mixed-cart";
import { albarakaCheckoutMode, isMixedRecurringCheckout } from "../../lib/donations/albaraka-checkout-mode";
import { albaraka3DLinkageError } from "../../lib/donations/albaraka-3d-verification";
import * as schedule from "../../lib/donations/recurring-schedule";
import * as billingSafety from "../../lib/donations/recurring-billing-safety";
import * as albaraka from "../../lib/albaraka";
import * as clientIp from "../../lib/tracking/client-ip";
import * as gifts from "../../lib/donations/gift-order";
import { toStripeMinorUnits } from "../../lib/stripe-amount";
import { gatewayDisplayAmounts } from "../../lib/donations/gateway-diagnostics";
import { resolvePaymentError } from "../../lib/donations/payment-error-catalog";

// A VM module boundary has no shared runtime type; all provider calls are replaced below.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const signupAt = new Date("2026-10-25T07:00:00Z");
class Clock extends Date {
  constructor(value?: string | number | Date) { super(value ?? signupAt); }
  static now() { return signupAt.getTime(); }
}
function load<T = Row>(file: string, dependencies: Row, globals: Row = {}): T {
  const loaded = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  new vm.Script(code).runInNewContext({ module: loaded, exports: loaded.exports, Date: Clock, Map, Set, Buffer, URL, URLSearchParams, Request, console: { ...console, error() {} }, process: { env: { STRIPE_SECRET_KEY: "fixture" } },
    require: (name: string) => dependencies[name] ?? {}, fetch: () => { throw new Error("External payment calls are forbidden in this fixture"); }, ...globals });
  return loaded.exports as T;
}
const { parseMainGateway } = load("lib/payment-gateway.ts", { "@/lib/donations/recurring-schedule": schedule });
const next = { NextRequest: Request, NextResponse: { json: (data: unknown, options?: { status?: number }) => ({ data, status: options?.status ?? 200 }) } };
const request = (body: unknown) => new Request("https://fixture.invalid/api/cart/payment", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === "AND") return expected.every((item: Row) => matches(row, item));
    if (key === "OR") return expected.some((item: Row) => matches(row, item));
    if (expected === null) return row[key] == null;
    if (expected && typeof expected === "object" && !(expected instanceof Date)) {
      if ("isSet" in expected) return (row[key] !== undefined) === expected.isSet;
      if ("not" in expected) return expected.not === null ? row[key] != null : row[key] !== undefined && row[key] !== expected.not;
      if ("in" in expected) return expected.in.includes(row[key]);
      if ("notIn" in expected) return !expected.notIn.includes(row[key]);
      if ("lte" in expected) return row[key] != null && row[key] <= expected.lte;
    }
    if (expected instanceof Date) return row[key]?.getTime() === expected.getTime();
    return row[key] === expected;
  });
}
function fixture(mainGateway = "ALBARAKA") {
  let counter = 10, bankCalls = 0, increments = 0, ready = true;
  const plans = new Map<string, Row>(), donations = new Map<string, Row>();
  const id = () => String(counter++).padStart(24, "0");
  const prisma: Row = {
    globalSettings: { findFirst: async () => ({ mainGateway, teamSupportEnabled: true, allowAnyAmount: true }) },
    user: { findUnique: async () => ({ id: "donor", preferredLang: "ar", email: "fixture@example.invalid", name: "Fixture" }) },
    campaign: { findMany: async () => [{ id: "project", isActive: true }], update: async () => { increments++; } },
    category: { update: async () => { increments++; } },
    subscription: {
      create: async ({ data }: Row) => { const row = { id: id(), chargeAttempts: 0, paymentCardId: null, paypalVaultId: null, ...data, items: data.items?.create ?? [], categoryItems: data.categoryItems?.create ?? [] }; plans.set(row.id, row); return row; },
      update: async ({ where, data }: Row) => Object.assign(plans.get(where.id)!, data),
      updateMany: async ({ where, data }: Row) => { const rows = [...plans.values()].filter(row => matches(row, where)); for (const row of rows) Object.assign(row, data); return { count: rows.length }; },
      findUnique: async ({ where }: Row) => plans.get(where.id),
      findMany: async ({ where }: Row) => {
        const { donations: relation, ...fields } = where;
        return [...plans.values()].filter(row => matches(row, fields) && (!relation?.some || [...donations.values()].some(donation => donation.subscriptionId === row.id && matches(donation, relation.some))));
      },
    },
    donation: {
      create: async ({ data }: Row) => { const row = { id: id(), paidAt: null, ...data, items: data.items?.create ?? [], categoryItems: data.categoryItems?.create ?? [] }; donations.set(row.id, row); return row; },
      update: async ({ where, data }: Row) => Object.assign(donations.get(where.id)!, data),
      findUnique: async ({ where }: Row) => donations.get(where.id),
      findFirst: async ({ where }: Row) => [...donations.values()].find(row => matches(row, where)),
      findMany: async ({where,take}:Row)=>[...donations.values()].filter(row=>matches(row,where)).sort((a,b)=>(b.paidAt?.getTime()??0)-(a.paidAt?.getTime()??0)).slice(0,take),
    },
  };
  prisma.$transaction = async (operation: unknown) => typeof operation === "function" ? operation(prisma) : Promise.all(operation as Promise<unknown>[]);
  const dependencies: Row = {
    "@/lib/donations/mixed-cart": mixed, "./mixed-cart": mixed,
    "./mongo-null": load("lib/donations/mongo-null.ts", {}),
    "@/lib/donations/payment-routing-server": { resolveNewCardPaymentRoute: async () => null },
    "@/lib/donations/payment-routing": { frozenPaymentRoute },
    "@/lib/tracking/client-ip": clientIp,
    "./recurring-attribution":{inheritRecurringAttribution:async()=>undefined},"server-only": {}, "next/server": next, "next-auth": { getServerSession: async () => ({ user: { id: "donor", role: "DONOR", name: "Fixture" } }) },
    "@/lib/prisma": { prisma }, "@/lib/locales": { isValidLocale: () => true },
    "@/lib/referral-server": { resolveReferralId: async () => null },
    "@/lib/attribution/sanitize": { sanitizeDonationAttribution: () => undefined },
    "@/lib/audit-log": { writeAuditLog: async () => {}, auditStreamForRole: () => "DONOR" },
    "@/lib/exchange/convert-amount-in-currency-to-usd": { normalizeDonationCurrencyCode: (value: string) => value, convertAmountInCurrencyToUsd: async (value: number) => value },
    "@/lib/exchange/rates-service": { getUsdBaseRatesForServer: async () => ({ USD: 1 }), convertAmountInCurrencyToUsd: (value: number) => value },
    "@/lib/donations/donor-country-code": { getDonorCountryCodeForSnapshot: async () => null },
    "@/lib/donations/recurring-schedule": schedule, "./recurring-schedule": schedule, "./recurring-billing-safety": billingSafety,
    "@/lib/payment-gateway": { parseMainGateway }, "@/lib/donations/gift-order": gifts,
    "@/lib/minbar/donation-amount": { parseLocalAmount: () => null },
    "@/lib/donations/access-token": { mintDonationAccessToken: () => "fixture-access" },
    "@/lib/events/after-response": { runAfterResponse: () => {} },
    "@/lib/tracking/donation-conversion-server": { sendDonationFailedConversions: async () => {} },
    "@/lib/card-crypto": { decryptCard: () => "5400619360964581" },
    "@/lib/albaraka": { ...albaraka, isAlbarakaRecurringCheckoutReady: () => ready, isAlbarakaRecurringEnabled: () => true,
      albarakaRecurringConfig: () => ({ merchantNo: "fixture", terminalNo: "fixture", encKey: "fixture-key", enabled: true }), albarakaChargeCurrency: () => "USD",
      albarakaService: async () => { bankCalls++; return { ServiceResponseData: { ResponseCode: "00" }, ReferenceCode: "fixture-ref" }; } },
    "@/lib/paypal": { PayPalError: class extends Error { status=400;body={}; }, isPayPalConfigured: () => true, isPayPalRecurringEnabled: () => true,
      paypalChargeFor: async (amount: number) => ({ value: amount.toFixed(2), currency: "USD" }),
      paypalAmountsMatch: (a: string, b: string) => a === b,
      paypalAuditView: (value: unknown) => value,
      paypalCaptureOf: (order: Row) => order.purchase_units[0].payments.captures[0],
      chargePayPalVault: async (input: Row) => { bankCalls++; return { id: "order", status: "COMPLETED", purchase_units: [{ custom_id: input.customId, payments: { captures: [{ id: "capture", status: "COMPLETED", amount: { value: input.value, currency_code: input.currency } }] } }] }; },
    },
  };
  dependencies["./recurring-lease"] = load("lib/donations/recurring-lease.ts", { "node:crypto": crypto });
  const checkout = load("app/api/cart/payment/route.ts", dependencies);
  const driver = load("lib/minbar/checkout.ts", { ...dependencies,
    "../donations/guest-access-client": { rememberGuestDonationAccess: () => false },
    "@/lib/minbar/donation-amount": { lineLocal: () => null },
    "@/lib/ai/concierge/client": { readConciergeAssisted: () => null, readConciergeTouched: () => null },
    "@/lib/attribution/client-payload": { getDonationAttributionPayload: () => ({}) },
  }, { Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: "Europe/Istanbul" }) }) },
    fetch: async (url: string, input: RequestInit) => {
      assert.equal(url, "/api/cart/payment");
      const response = await checkout.POST(request(JSON.parse(String(input.body))));
      return { ok: response.status === 200, status: response.status, json: async () => response.data };
    } });
  const createCardDonation = driver.createDonation;
  driver.createDonation = async (input: Row) => {
    const result = await createCardDonation({ ...input, method: input.method === "PAYPAL" ? "CARD" : input.method });
    if (input.method === "PAYPAL") {
      // Legacy PayPal fixture only: new recurring checkout rejects this rail.
      const plan = plans.get(result.subscriptionId)!;
      Object.assign(plan, { provider: "PAYPAL" });
      Object.assign(donations.get(result.id)!, { provider: "PAYPAL", paymentMethod: "PAYPAL", providerRaw: null });
    }
    return result;
  };
  const settlement = load("lib/donations/albaraka-settlement.ts", dependencies);
  const paypalSettlement = load("lib/donations/paypal-donation.ts", dependencies);
  dependencies["@/lib/donations/paypal-donation"] = paypalSettlement;
  return { plans, donations, prisma, dependencies, checkout, driver, settlement, paypalSettlement,
    albarakaWorker: load("lib/donations/albaraka-recurring.ts", dependencies), paypalWorker: load("lib/donations/paypal-recurring.ts", dependencies),
    calls: () => bankCalls, increments: () => increments, setReady: (value: boolean) => { ready = value; } };
}

for (const frequency of ["DAILY", "FRIDAY", "MONTHLY"] as const) {
  for (const rail of ["ALBARAKA", "PAYPAL"] as const) {
    test(`${rail} ${frequency}: signup is unsettled, first payment activates the chosen schedule, and the due cycle runs once`, async () => {
      const f = fixture();
      const result = await f.driver.createDonation({ items: [{ projectId: "fixture-project", amount: 100, freqKey: frequency.toLowerCase(), schedule: { hour: 9, minute: 30, ...(frequency === "MONTHLY" ? { dayOfMonth: 15 } : {}) } }], projects: [{ id: "project", slug: "fixture-project" }], currency: "USD", locale: "ar", method: rail === "PAYPAL" ? "PAYPAL" : "CARD", guest: null, teamSupport: 20, teamSupportRecurring: false });
      const plan = f.plans.get(result.subscriptionId)!, donation = f.donations.get(result.id)!;
      assert.equal(plan.timezone, "Europe/Istanbul");
      assert.equal(plan.provider, rail); assert.equal(plan.frequency, frequency);
      assert.equal(plan.lastBillingDate, null); assert.equal(donation.paidAt, null);
      assert.equal(plan.teamSupport, 0); assert.equal(donation.totalAmount, 120);
      assert.equal(plan.amountUSD, 100); assert.equal(plan.consentSnapshot.amount, 100);
      assert.equal(plan.consentSnapshot.nextChargeAt, plan.nextBillingDate.toISOString());
      const worker = rail === "ALBARAKA" ? f.albarakaWorker.chargeDueAlbarakaSubscriptions : f.paypalWorker.chargeDuePayPalSubscriptions;
      if (rail === "ALBARAKA") Object.assign(plan, { paymentCardId: "card", paymentCard: { expiryDate: "12/29", cardNumber: "encrypted" } });
      else plan.paypalVaultId = "vault";
      const dueAt = new Date(plan.nextBillingDate);
      // An abandoned checkout must not be charged just because a card/vault was saved.
      const abandoned = await worker({ now: dueAt }); assert.equal(abandoned.scanned, 0); assert.equal(f.calls(), 0);
      // The old monthly endpoint stamped this optimistically before payment.
      // A legacy date is not proof of a settled first donation.
      plan.lastBillingDate = signupAt;
      const legacyUnpaid = await worker({ now: dueAt }); assert.equal(legacyUnpaid.scanned, 0); assert.equal(f.calls(), 0);
      plan.lastBillingDate = null;
      if (rail === "ALBARAKA") await f.settlement.settleAlbarakaDonation(donation.id, { ServiceResponseData: { ResponseCode: "00" } });
      else await f.paypalSettlement.settlePayPalDonation({ donationId: donation.id, orderId: "first", captureId: "first", paidAmount: 120, paidCurrency: "USD", audit: {}, vault: { id: "vault", customerId: null }, paidAt: signupAt });
      assert.equal(plan.status, "ACTIVE"); assert.ok(donation.paidAt); assert.ok(plan.lastBillingDate);
      const expectedNext = schedule.firstChargeForPlan({ frequency: plan.frequency, timezone: plan.timezone, scheduleRule: plan.scheduleRule }, signupAt);
      assert.equal(plan.nextBillingDate.toISOString(), expectedNext.toISOString());
      const concurrentRuns = await Promise.all([worker({ now: dueAt }), worker({ now: dueAt })]);
      assert.equal(concurrentRuns.reduce((sum: number, run: Row) => sum + run.charged.length, 0), 1, "two overlapping workers must settle exactly one cycle"); assert.equal(f.calls(), 1);
      assert.equal(plan.billingLeaseToken, null); assert.equal(plan.billingLeaseUntil, null);
      assert.ok(plan.nextBillingDate > dueAt); assert.equal(f.increments(), 2);
      const secondRun = await worker({ now: dueAt }); assert.equal(secondRun.scanned, 0); assert.equal(f.calls(), 1);
    });
  }
}

test("recurring checkout never stores supplied PAN/CVV in subscription or donation", async () => {
  const f = fixture();
  const card = {
    cardNumber: "5555555555554444", expiryDate: "12/29",
    cvv: "987", cardholderName: "Synthetic Cardholder",
  };
  const result = await f.checkout.POST(request({
    items: [{ campaignId: "project", amount: 10 }],
    type: "DAILY", currency: "USD", paymentMethod: "CARD",
    cardDetails: card,
  }));
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const plan = [...f.plans.values()][0];
  const donation = [...f.donations.values()][0];
  assert.ok(plan);
  assert.ok(donation);
  assert.equal(plan.cardDetails, null, "recurring subscription must not persist checkout PAN/CVV");
  assert.equal(donation.cardDetails, null);
  const persisted = JSON.stringify({ plan, donation, response: result.data });
  for (const secret of [card.cardNumber, card.cvv, card.cardholderName]) {
    assert.equal(persisted.includes(secret), false, "checkout must not store/return card-secret material");
  }
});

test("unavailable recurring card checkout creates neither plan nor donation", async () => {
  const f = fixture(); f.setReady(false);
  const result = await f.checkout.POST(request({ items: [{ campaignId: "project", amount: 100 }], type: "DAILY", currency: "USD", paymentMethod: "CARD" }));
  assert.equal(result.status, 400); assert.equal(result.data.code, "RECURRING_UNAVAILABLE");
  assert.equal(f.plans.size, 0); assert.equal(f.donations.size, 0); assert.equal(f.calls(), 0);
});

async function paidDailyCardPlan() {
  const f = fixture();
  const checkout = await f.driver.createDonation({ items: [{ projectId: "fixture-project", amount: 1, freqKey: "daily", schedule: { hour: 9, minute: 30 } }], projects: [{ id: "project", slug: "fixture-project" }], currency: "USD", locale: "ar", method: "CARD", guest: null, teamSupport: 0, teamSupportRecurring: false });
  const plan = f.plans.get(checkout.subscriptionId)!;
  Object.assign(plan, { paymentCardId: "card", paymentCard: { expiryDate: "12/29", cardNumber: "encrypted" } });
  await f.settlement.settleAlbarakaDonation(checkout.id, { ServiceResponseData: { ResponseCode: "00" } });
  return { ...f, plan, dueAt: new Date(plan.nextBillingDate) };
}

for (const code of ["05", "0005"]) test(`a declined renewal (${code}) retains the attempted bank amount and cycle and explains the actual decline`, async () => {
  const f = await paidDailyCardPlan();
  let calls = 0;
  const reply = { ServiceResponseData: { ResponseCode: code, ResponseDescription: "Onaylanmadi" } };
  f.dependencies["@/lib/albaraka"].albarakaService = async (_type: string, body: Row) => {
    calls++;
    assert.equal(body.CardInformationData.Cvc2, "");
    const renewal = [...f.donations.values()].find(row => row.providerTxnType === "RecurringSale")!;
    renewal.providerRaw.otherEvidence = "retain-existing-metadata";
    return reply;
  };
  const run = await f.albarakaWorker.chargeDueAlbarakaSubscriptions({ now: f.dueAt });
  assert.equal(run.failed.length, 1); assert.equal(run.charged.length, 0); assert.equal(calls, 1);
  const renewal = f.donations.get(run.failed[0].donationId)!;
  assert.equal(renewal.status, "FAILED"); assert.equal(renewal.paidAt, null);assert.equal(renewal.billingReason,"subscription_cycle");
  assert.equal(renewal.amount, 1); assert.equal(renewal.totalAmount, 1); assert.equal(renewal.currency, "USD");
  assert.equal(renewal.providerRaw.albarakaRecurring?.cycle, f.dueAt.toISOString());
  assert.equal(renewal.providerRaw.albarakaRecurring?.attempt, 1);
  assert.equal(renewal.providerRaw.otherEvidence, "retain-existing-metadata");
  assert.deepEqual(gatewayDisplayAmounts({ provider: renewal.provider, providerRaw: renewal.providerRaw, paidAt: renewal.paidAt, paidAmount: null, paidCurrency: null }), { paidAmount: null, paidCurrency: null, requestedGatewayAmount: 1, requestedGatewayCurrency: "USD" });
  assert.equal(renewal.providerProcReturnCode, "05");
  assert.equal(resolvePaymentError(renewal).key, "cardDeclined");
  assert.equal(f.increments(), 1, "a declined renewal never increases project income");
  assert.equal(f.plan.lastBillingDate.getTime(), signupAt.getTime());
  assert.equal(f.plan.nextBillingDate.getTime(), f.dueAt.getTime() + 3_600_000);
  await f.albarakaWorker.chargeDueAlbarakaSubscriptions({ now: f.dueAt });
  assert.equal(calls, 1, "the declined cycle is not retried before the configured retry time");
});

for (const response of ["decline", "unknown"]) test(`a late ${response} cannot overwrite a renewal already settled by another worker or schedule another charge`, async () => {
  const f = await paidDailyCardPlan();
  let notifications = 0, conversions = 0;
  f.dependencies["@/lib/events/after-response"].runAfterResponse = () => { notifications++; };
  f.dependencies["@/lib/tracking/donation-conversion-server"].sendDonationFailedConversions = async () => { conversions++; };
  const settledNext = new Date(f.dueAt.getTime() + 86_400_000);
  f.dependencies["@/lib/albaraka"].albarakaService = async () => {
    const renewal = [...f.donations.values()].find(row => row.providerTxnType === "RecurringSale")!;
    Object.assign(renewal, { status: "PAID", paidAt: f.dueAt, providerProcReturnCode: "00" });
    Object.assign(f.plan, { lastBillingDate: f.dueAt, nextBillingDate: settledNext, chargeAttempts: 0 });
    if (response === "unknown") throw new Error("Bank connection closed before its answer arrived");
    return { ServiceResponseData: { ResponseCode: "05", ResponseDescription: "Late inconsistent response" } };
  };
  f.dependencies["@/lib/albaraka"].albarakaInquireSale = async () => ({ state: "unknown" });
  f.dependencies["@/lib/albaraka"].albarakaReverseSale = async () => ({ ServiceResponseData: { ResponseCode: "05" } });
  const run = await f.albarakaWorker.chargeDueAlbarakaSubscriptions({ now: f.dueAt });
  const renewal = [...f.donations.values()].find(row => row.providerTxnType === "RecurringSale")!;
  assert.equal(renewal.status, "PAID"); assert.equal(renewal.providerProcReturnCode, "00");
  assert.equal(f.plan.nextBillingDate.getTime(), settledNext.getTime());
  assert.equal(f.plan.chargeAttempts, 0); assert.equal(notifications, 0); assert.equal(conversions, 0);
  assert.equal(run.failed.length, 0); assert.equal(run.skipped[0].result, "already_attempted");
});

test("an unsettled renewal with an unknown bank outcome remains paused without another debit or failure notification", async () => {
  const f = await paidDailyCardPlan();
  let notifications = 0, calls = 0;
  f.dependencies["@/lib/events/after-response"].runAfterResponse = () => { notifications++; };
  f.dependencies["@/lib/albaraka"].albarakaService = async () => { calls++; throw new Error("Bank timeout"); };
  f.dependencies["@/lib/albaraka"].albarakaInquireSale = async () => ({ state: "unknown" });
  f.dependencies["@/lib/albaraka"].albarakaReverseSale = async () => ({ ServiceResponseData: { ResponseCode: "05" } });
  const run = await f.albarakaWorker.chargeDueAlbarakaSubscriptions({ now: f.dueAt });
  const renewal = f.donations.get(run.failed[0].donationId)!;
  assert.equal(run.failed[0].result, "unreachable"); assert.equal(renewal.paidAt, null);
  assert.equal(renewal.providerTxnResult, "Unknown"); assert.equal(f.plan.status, "PAUSED");
  assert.equal(renewal.providerRaw.albarakaRecurring.cycle, f.dueAt.toISOString());
  assert.equal(notifications, 0); assert.equal(f.increments(), 1);
  await f.albarakaWorker.chargeDueAlbarakaSubscriptions({ now: new Date(f.dueAt.getTime() + 86_400_000) });
  assert.equal(calls, 1, "an uncertain charge cannot be debited again by the scheduler");
});

for (const frequency of ["DAILY", "FRIDAY", "MONTHLY"]) {
  test(`legacy donation endpoint delegates ${frequency} to the same recurring checkout`, async () => {
    let forwarded: unknown;
    const route = load("app/api/donations/route.ts", { "next/server": next, "@/lib/donations/recurring-schedule": schedule,
      "@/app/api/cart/payment/route": { POST: async (req: Request) => { forwarded = await req.json(); return { status: 200, data: { success: true } }; } } });
    const body = { type: frequency, items: [{ campaignId: "project", amount: 100 }], currency: "USD", paymentMethod: "CARD", timezone: "Europe/Istanbul", schedule: { hour: 9, minute: 30 } };
    const result = await route.POST(request(body)); assert.equal(result.status, 200); assert.deepEqual(forwarded, body);
  });
}

function stripeFixture(withSecret = true) {
  let creates = 0, retrieves = 0;
  const options: Array<[Row, Row]> = [];
  const plan: Row = { id: "plan", provider: "STRIPE", frequency: "MONTHLY", timezone: "Europe/Istanbul", amount: 100, teamSupport: 0, coverFees: false, nextBillingDate: new Date("2026-11-25T07:00:00Z") };
  const donation: Row = { id: "donation", donorId: "donor", donor: { id: "donor", email: null, name: null }, subscription: plan, currency: "USD", totalAmount: 120, status: "PAID", paidAt: null, items: [], categoryItems: [], createdAt: signupAt };
  const subscription: Row = { id: "sub_fixture", latest_invoice: { id: "in_fixture", status: "open", ...(withSecret ? { confirmation_secret: { client_secret: "fixture-confirmation" } } : {}) } };
  class Stripe {
    customers = { search: async () => ({ data: [{ id: "cus_fixture" }] }) };
    products = { create: async () => ({ id: "prod_fixture" }) };
    subscriptions = { create: async (input: Row, config: Row) => { creates++; options.push([input, config]); return subscription; }, retrieve: async (_id: string, input: Row) => { retrieves++; assert.equal(input.expand[0], "latest_invoice.confirmation_secret"); return subscription; } };
  }
  const route = load("app/api/stripe/charge/route.ts", {
    "@/lib/donations/payment-routing": { frozenPaymentRoute }, "next/server": next, "next-auth": { getServerSession: async () => ({ user: { id: "donor" } }) }, stripe: Stripe,
    "@/lib/stripe-amount": { toStripeMinorUnits }, "@/lib/donations/recurring-schedule": schedule,
    "@/lib/prisma": { prisma: { donation: { findUnique: async () => donation, update: async ({ data }: Row) => Object.assign(donation, data) }, subscription: { update: async ({ data }: Row) => Object.assign(plan, data) }, $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops) } } });
  return { route, plan, donation, subscription, options, creates: () => creates, retrieves: () => retrieves };
}

test("monthly Stripe signup uses the current confirmation secret, persists linkage and reuses the subscription", async () => {
  const f = stripeFixture();
  const first = await f.route.POST(request({ donationId: "donation" })); assert.equal(first.status, 200); assert.equal(first.data.clientSecret, "fixture-confirmation");
  assert.equal(f.options[0][0].expand[0], "latest_invoice.confirmation_secret"); assert.equal(f.options[0][1].idempotencyKey, "recurring-signup-plan");
  assert.equal(f.options[0][0].items[0].price_data.unit_amount, 10000); assert.equal(f.options[0][0].add_invoice_items[0].price_data.unit_amount, 12000);
  assert.equal(f.plan.stripeSubscriptionId, "sub_fixture"); assert.equal(f.donation.providerOrderId, "in_fixture");
  const again = await f.route.POST(request({ donationId: "donation" })); assert.equal(again.status, 200); assert.equal(f.creates(), 1); assert.equal(f.retrieves(), 1);
  f.subscription.latest_invoice.status = "paid";
  const paid = await f.route.POST(request({ donationId: "donation" })); assert.equal(paid.status, 409); assert.equal(f.creates(), 1);
});

test("a missing Stripe secret retains the external subscription link so retry cannot create another plan", async () => {
  const f = stripeFixture(false);
  const first = await f.route.POST(request({ donationId: "donation" })); assert.equal(first.status, 500);
  assert.equal(f.plan.stripeSubscriptionId, "sub_fixture"); assert.equal(f.donation.providerOrderId, "in_fixture");
  const retry = await f.route.POST(request({ donationId: "donation" })); assert.equal(retry.status, 409); assert.equal(f.creates(), 1);
});

test("one scheduler provider throwing does not stop the other provider", async () => {
  let paypalCalls = 0;
  const empty = { charged: [], failed: [], skipped: [], scanned: 0, enabled: true, dryRun: false };
  const route = load("app/api/cron/recurring-charges/route.ts", { "next/server": next, "@/lib/telegram/client": { tgNotify: async () => true }, "@/lib/events/after-response": { runAfterResponse: () => {} }, "@/lib/communication/cron-auth": { isCronAuthorizationValid: () => true },
    "@/lib/donations/albaraka-recurring": { chargeDueAlbarakaSubscriptions: async () => { throw new Error("fixture provider error"); } },
    "@/lib/donations/paypal-recurring": { chargeDuePayPalSubscriptions: async () => { paypalCalls++; return empty; } },
    "@/lib/audit-log": { writeAuditLog: async () => {} } });
  const req = { headers: new Headers(), nextUrl: new URL("https://fixture.invalid/api/cron/recurring-charges?dryRun=1") };
  const result = await route.GET(req); assert.equal(paypalCalls, 1); assert.equal(result.status, 500); assert.equal(result.data.ok, false); assert.equal(result.data.paypal.scanned, 0);
});

for (const mismatch of ["ALBARAKA", "DAILY", "FRIDAY"]) {
  test(`Stripe refuses a plan assigned to ${mismatch} without creating an external subscription`, async () => {
    const f = stripeFixture();
    if (mismatch === "ALBARAKA") f.plan.provider = mismatch; else f.plan.frequency = mismatch;
    const result = await f.route.POST(request({ donationId: "donation" }));
    assert.equal(result.status, 400); assert.equal(f.creates(), 0);
  });
}

test("the browser checkout driver preserves the recurring-unavailable code without creating an order", async () => {
  const f = fixture(); f.setReady(false);
  await assert.rejects(() => f.driver.createDonation({ items: [{ projectId: "fixture-project", amount: 100, freqKey: "friday" }], projects: [{ id: "project", slug: "fixture-project" }], currency: "USD", method: "CARD", guest: null, locale: "ar", teamSupport: 0, teamSupportRecurring: true }), (error: unknown) => {
    assert.equal((error as { code?: string }).code, "RECURRING_UNAVAILABLE"); return true;
  });
  assert.equal(f.plans.size, 0); assert.equal(f.calls(), 0);
});

for (const currency of ["USD", "TRY", "EUR", "SAR"]) test(`the real cart writer freezes the one-time ${currency} route and refuses a mismatched preview before creating anything`, async () => {
 const f = fixture(); const route = decideNewCardRoute({ mainGateway: "ALBARAKA", payforEnabled: true, saudiEnabled: true, currency, ipCountry: "SA", now: signupAt });
 f.dependencies["@/lib/donations/payment-routing-server"].resolveNewCardPaymentRoute = async (_headers: unknown, input: Row) => input.method === "CARD" && input.type === "ONE_TIME" ? route : null;
 const body = { items: [{ campaignId: "project", amount: 25 }], currency, type: "ONE_TIME", paymentMethod: "CARD", expectedGateway: "ALBARAKA" };
 const mismatch = await f.checkout.POST(request(body)); assert.equal(mismatch.status, 409); assert.equal(mismatch.data.code, "PAYMENT_ROUTING_CHANGED"); assert.equal(mismatch.data.gateway, "PAYFOR"); assert.equal(f.donations.size, 0); assert.equal(f.plans.size, 0);
 const accepted = await f.checkout.POST(request({ ...body, expectedGateway: "PAYFOR" })); assert.equal(accepted.status, 200); assert.equal(f.donations.size, 1);
 const donation = [...f.donations.values()][0]; assert.equal(donation.provider, "PAYFOR"); assert.equal(donation.currency, currency); assert.equal(donation.totalAmount, 25); assert.equal(donation.providerRaw.paymentRouting.reason, "SA_IP"); assert.equal(f.calls(), 0);
});


test("an expired recurring card retains a repairable failed plan and never emits a false cancellation",async()=>{
 const f=await paidDailyCardPlan(),events:string[]=[];f.plan.paymentCard.expiryDate="01/20";
 f.dependencies["@/lib/events/after-response"].runAfterResponse=(work:()=>unknown)=>work();
 f.dependencies["@/lib/events/dispatch"]={dispatchEvent:(event:string)=>events.push(event)};
 const result=await f.albarakaWorker.chargeDueAlbarakaSubscriptions({now:f.dueAt});
 assert.equal(result.failed[0].result,"card_expired");assert.equal(f.plan.status,"PAYMENT_FAILED");assert.equal(f.calls(),0);assert.deepEqual(events,[]);assert.equal(f.donations.size,1);
});

async function confirmedPlan(rail:"ALBARAKA"|"PAYPAL",frequency:"DAILY"|"FRIDAY"|"MONTHLY"="DAILY") {
 const f=fixture(),checkout=await f.driver.createDonation({items:[{projectId:"fixture-project",amount:1,freqKey:frequency.toLowerCase(),schedule:{hour:19,minute:30,...(frequency==="MONTHLY"?{dayOfMonth:1}:{})}}],projects:[{id:"project",slug:"fixture-project"}],currency:"USD",locale:"ar",method:rail==="PAYPAL"?"PAYPAL":"CARD",guest:null,teamSupport:0,teamSupportRecurring:false}),plan=f.plans.get(checkout.subscriptionId)!;
 if(rail==="ALBARAKA")Object.assign(plan,{paymentCardId:"card",paymentCard:{expiryDate:"12/29",cardNumber:"encrypted"}});else plan.paypalVaultId="vault";
 if(rail==="ALBARAKA")await f.settlement.settleAlbarakaDonation(checkout.id,{ServiceResponseData:{ResponseCode:"00"}});else await f.paypalSettlement.settlePayPalDonation({donationId:checkout.id,orderId:"first",captureId:"first",paidAmount:1,paidCurrency:"USD",audit:{},vault:{id:"vault",customerId:null},paidAt:signupAt});
 return{...f,plan,first:f.donations.get(checkout.id)!,worker:rail==="ALBARAKA"?f.albarakaWorker.chargeDueAlbarakaSubscriptions:f.paypalWorker.chargeDuePayPalSubscriptions};
}
for(const rail of ["ALBARAKA","PAYPAL"] as const){
 test(`${rail}: late 03:00 daily success prevents 19:30; following day collects only once`,async()=>{
  const f=await confirmedPlan(rail),paidAt=new Date("2026-11-02T00:00:00Z"),due=new Date("2026-11-02T16:30:00Z");
  f.donations.set("retry",{...f.first,id:"retry",paidAt,billingReason:"subscription_cycle",providerTxnType:rail==="ALBARAKA"?"RecurringSale":"RecurringCapture"});Object.assign(f.plan,{lastBillingDate:paidAt,nextBillingDate:due});
  const count=f.donations.size,snapshot=JSON.stringify(f.plan);assert.equal((await f.worker({now:due,dryRun:true})).skipped[0].result,"schedule_postponed");assert.equal(JSON.stringify(f.plan),snapshot);
  assert.equal((await f.worker({now:due})).skipped[0].result,"schedule_postponed");assert.equal(f.calls(),0);assert.equal(f.donations.size,count);assert.equal(f.plan.nextBillingDate.toISOString(),"2026-11-03T16:30:00.000Z");
  const next=new Date(f.plan.nextBillingDate);assert.equal((await f.worker({now:next})).charged.length,1);await f.worker({now:next});assert.equal(f.calls(),1);assert.equal(f.plan.nextBillingDate.toISOString(),"2026-11-04T16:30:00.000Z");
 });
 test(`${rail}: October 31 signup / November 1 old renewal is postponed before a provider call`,async()=>{
  const f=await confirmedPlan(rail,"MONTHLY"),paidAt=new Date("2026-10-31T12:00:00Z"),due=new Date("2026-11-01T16:30:00Z");f.first.paidAt=paidAt;Object.assign(f.plan,{lastBillingDate:paidAt,nextBillingDate:due});assert.equal((await f.worker({now:due})).skipped[0].result,"schedule_postponed");assert.equal(f.calls(),0);assert.equal(f.plan.nextBillingDate.toISOString(),"2026-12-01T16:30:00.000Z");assert.equal((await f.worker({now:new Date(f.plan.nextBillingDate)})).charged.length,1);assert.equal(f.calls(),1);assert.equal(f.plan.nextBillingDate.toISOString(),"2027-01-01T16:30:00.000Z");
 });
 test(`${rail}: Saturday retry moves to Friday without erasing attempts`,async()=>{
  const f=await confirmedPlan(rail,"FRIDAY"),sat=new Date("2026-11-07T12:00:00Z");Object.assign(f.plan,{nextBillingDate:sat,chargeAttempts:2});assert.equal((await f.worker({now:sat})).skipped[0].result,"schedule_postponed");assert.equal(f.calls(),0);assert.equal(f.plan.chargeAttempts,2);assert.equal(f.plan.nextBillingDate.toISOString(),"2026-11-13T16:30:00.000Z");
 });
 test(`${rail}: unresolved old capture blocks a resumed plan without creating a new attempt`,async()=>{
  const f=await confirmedPlan(rail),due=new Date(f.plan.nextBillingDate);f.donations.set("unknown",{...f.first,id:"unknown",paidAt:null,status:"FAILED",billingReason:"subscription_cycle",providerTxnResult:"Unknown"});const count=f.donations.size;
  assert.equal((await f.worker({now:due})).failed[0].result,"review_required");assert.equal(f.calls(),0);assert.equal(f.plan.status,"PAUSED");assert.equal(f.plan.lastChargeError,"RECURRING_OUTCOME_REVIEW_REQUIRED");assert.equal(f.donations.size,count);
 });
 test(`${rail}: cancellation during capture cannot restart future billing`,async()=>{
  const f=await confirmedPlan(rail),due=new Date(f.plan.nextBillingDate),provider=f.dependencies[rail==="ALBARAKA"?"@/lib/albaraka":"@/lib/paypal"],name=rail==="ALBARAKA"?"albarakaService":"chargePayPalVault",original=provider[name];provider[name]=async(...args:unknown[])=>{f.plan.status="CANCELLED";return original(...args);};
  assert.equal((await f.worker({now:due})).charged.length,1);assert.equal(f.plan.status,"CANCELLED");await f.worker({now:new Date(due.getTime()+86400000)});assert.equal(f.calls(),1);
 });
 for(const status of ["PAUSED","CANCELLED"])test(`${rail}: late first success preserves donor ${status}`,async()=>{
  const f=fixture(),result=await f.driver.createDonation({items:[{projectId:"fixture-project",amount:1,freqKey:"monthly"}],projects:[{id:"project",slug:"fixture-project"}],currency:"USD",locale:"ar",method:rail==="PAYPAL"?"PAYPAL":"CARD",guest:null,teamSupport:0,teamSupportRecurring:false}),plan=f.plans.get(result.subscriptionId)!;plan.status=status;
  if(rail==="ALBARAKA")await f.settlement.settleAlbarakaDonation(result.id,{ServiceResponseData:{ResponseCode:"00"}});else await f.paypalSettlement.settlePayPalDonation({donationId:result.id,orderId:"first",captureId:"first",paidAmount:1,paidCurrency:"USD",audit:{},vault:{id:"vault",customerId:null},paidAt:signupAt});assert.ok(f.donations.get(result.id)!.paidAt);assert.equal(plan.status,status);assert.ok(plan.lastBillingDate);assert.equal(f.calls(),0);
 });
 test(`${rail}: midnight crossed during capture uses the actual settlement day`,async()=>{
  const f=await confirmedPlan(rail),before=new Date("2026-11-02T20:59:00Z"),after=new Date("2026-11-02T21:01:00Z");let clock=before.getTime();f.plan.nextBillingDate=before;
  const provider=f.dependencies[rail==="ALBARAKA"?"@/lib/albaraka":"@/lib/paypal"],name=rail==="ALBARAKA"?"albarakaService":"chargePayPalVault",original=provider[name];provider[name]=async(...args:unknown[])=>{const result=await original(...args);clock=after.getTime();return result;};
  class PaymentClock extends Clock{static now(){return clock;}}
  const workerModule=load(rail==="ALBARAKA"?"lib/donations/albaraka-recurring.ts":"lib/donations/paypal-recurring.ts",f.dependencies,{Date:PaymentClock}),worker=rail==="ALBARAKA"?workerModule.chargeDueAlbarakaSubscriptions:workerModule.chargeDuePayPalSubscriptions;
  assert.equal((await worker({now:before})).charged.length,1);assert.equal(f.plan.lastBillingDate.toISOString(),after.toISOString());assert.equal(f.plan.nextBillingDate.toISOString(),"2026-11-04T16:30:00.000Z");await worker({now:new Date("2026-11-03T16:30:00Z")});assert.equal(f.calls(),1);
 });
}
for(const response of ["decline","unknown"])test(`PayPal: late ${response} cannot replace confirmed payment or schedule a retry`,async()=>{
 const f=await confirmedPlan("PAYPAL"),due=new Date(f.plan.nextBillingDate),next=new Date(due.getTime()+86400000);let sends=0;f.dependencies["@/lib/events/after-response"].runAfterResponse=()=>{sends++;};
 f.dependencies["@/lib/paypal"].chargePayPalVault=async()=>{const row=[...f.donations.values()].find(row=>row.billingReason==="subscription_cycle")!;Object.assign(row,{paidAt:due,status:"PAID",providerTxnResult:"Success"});Object.assign(f.plan,{lastBillingDate:due,nextBillingDate:next,chargeAttempts:0});if(response==="unknown")throw new Error("Synthetic timeout");throw new f.dependencies["@/lib/paypal"].PayPalError("Synthetic decline");};
 assert.equal((await f.worker({now:due})).skipped[0].result,"already_attempted");assert.equal(f.plan.nextBillingDate,next);assert.equal(f.plan.chargeAttempts,0);assert.equal(f.plan.status,"ACTIVE");assert.equal(sends,0);
});
for(const rail of ["ALBARAKA","PAYPAL"] as const)test(`${rail}: Friday window is checked again after preparing the attempt`,async()=>{
 const f=await confirmedPlan(rail,"FRIDAY"),before=new Date("2026-11-06T20:59:00Z"),after=new Date("2026-11-06T21:01:00Z");let clock=before.getTime();f.plan.nextBillingDate=before;
 const create=f.prisma.donation.create;f.prisma.donation.create=async(...args:unknown[])=>{const row=await create(...args);clock=after.getTime();return row;};
 f.prisma.donation.updateMany=async({where,data}:Row)=>{const selected=[...f.donations.values()].filter(row=>matches(row,where));for(const row of selected)Object.assign(row,data);return{count:selected.length};};
 class PaymentClock extends Clock{static now(){return clock;}}
 const workerModule=load(rail==="ALBARAKA"?"lib/donations/albaraka-recurring.ts":"lib/donations/paypal-recurring.ts",f.dependencies,{Date:PaymentClock}),worker=rail==="ALBARAKA"?workerModule.chargeDueAlbarakaSubscriptions:workerModule.chargeDuePayPalSubscriptions;
 assert.equal((await worker({now:before})).skipped[0].result,"schedule_postponed");assert.equal(f.calls(),0);assert.equal(f.plan.chargeAttempts,0);assert.equal(f.plan.nextBillingDate.toISOString(),"2026-11-13T16:30:00.000Z");
 const row=[...f.donations.values()].find(row=>row.billingReason==="subscription_cycle")!;assert.equal(row.paidAt,null);assert.match(row.providerErrorMessage,/NOT_SENT/);
});

for (const [frequency, verificationPassed] of [["DAILY", true], ["FRIDAY", true], ["MONTHLY", true], ["MONTHLY", false], ["MULTI", true], ["MULTI", false]] as const) test(`mixed TRY ${frequency} ${verificationPassed ? "approved" : "rejected"}: split accounting → 3D page → one capture → recurring-only 2D renewal`, async () => {
  const f = fixture();
  const multi = frequency === "MULTI";
  const principal = multi ? 1 : 250, onceAmount = multi ? 1 : 500, combined = multi ? 4 : 750;
  const planFrequency = multi ? "DAILY" : frequency;
  const cfg = { merchantNo: "900000001", terminalNo: "90000002", posnetId: "900000003", encKey: "test-key-never-live", tdsUrl: "https://bank.invalid/3d", serviceUrl: "https://bank.invalid/api", useOOS: false, useJokerVadaa: false };
  const bankPayloads: Row[] = [], bankTerminals: string[] = [], cards = new Map<string, Row>();
  const bankAdapter = f.dependencies["@/lib/albaraka"];
  const originalSale = bankAdapter.albarakaService;
  bankAdapter.albarakaConfig = () => cfg;
  bankAdapter.albaraka2DConfig = () => ({ ...cfg, terminalNo: "90000004" });
  bankAdapter.albarakaChargeCurrency = () => "DONOR";
  bankAdapter.albarakaService = async (operation: string, body: Row, options: Row) => {
    bankPayloads.push(body); bankTerminals.push(options.config.terminalNo);
    return originalSale(operation, body, options);
  };
  const rates = f.dependencies["@/lib/exchange/rates-service"];
  rates.getUsdBaseRatesForServer = async () => ({ USD: 1, TRY: multi ? 1 : 50 });
  rates.convertAmountInCurrencyToUsd = (value: number, currency: string) => currency === "TRY" ? value / (multi ? 1 : 50) : value;
  f.dependencies["@/lib/exchange/convert-amount-in-currency-to-usd"].convertAmountInCurrencyToUsd = async (value: number, currency: string) => currency === "TRY" ? value / (multi ? 1 : 50) : value;
  f.prisma.creditCard = {
    create: async ({ data }: Row) => { const card = { id: "c".repeat(24), ...data }; cards.set(card.id, card); return card; },
  };
  f.dependencies["@/lib/card-crypto"].encryptCard = () => "encrypted-fixture";
  f.dependencies["@/lib/card-crypto"].detectCardType = () => "visa";
  f.prisma.donation.updateMany = async ({ where, data }: Row) => {
    const rows = [...f.donations.values()].filter(row => matches(row, where));
    for (const row of rows) Object.assign(row, data);
    return { count: rows.length };
  };
  const originalFindDonation = f.prisma.donation.findUnique;
  f.prisma.donation.findUnique = async (args: Row) => {
    const row = await originalFindDonation(args);
    return row && args.include?.subscription ? { ...row, subscription: f.plans.get(row.subscriptionId) } : row;
  };
  const originalFindPlans = f.prisma.subscription.findMany;
  f.prisma.subscription.findMany = async (args: Row) => (await originalFindPlans(args)).map((row: Row) => ({ ...row, paymentCard: cards.get(row.paymentCardId) }));
  const mixedResult = await f.driver.createDonation({
    items: multi ? ["once", "daily", "friday", "monthly"].map(freqKey => ({ projectId: "fixture-project", amount: 1, freqKey, schedule: { hour: 9, minute: 30, ...(freqKey === "monthly" ? { dayOfMonth: 15 } : {}) } })) : [
      { projectId: "fixture-project", amount: 10, freqKey: "once" },
      { projectId: "fixture-project", amount: 5, freqKey: planFrequency.toLowerCase(), schedule: { hour: 9, minute: 30, ...(planFrequency === "MONTHLY" ? { dayOfMonth: 15 } : {}) } },
    ], projects: [{ id: "project", slug: "fixture-project" }], currency: "TRY", locale: "ar", method: "CARD", guest: null, teamSupport: 0, teamSupportRecurring: false,
  });
  const plan = f.plans.get(mixedResult.subscriptionId)!, first = f.donations.get(mixedResult.id)!;
  assert.equal(first.totalAmount, principal);
  const oneTime = [...f.donations.values()].find(row => !row.subscriptionId)!;
  assert.equal(oneTime.totalAmount, onceAmount); assert.equal(oneTime.subscriptionId, null);
  assert.equal(first.items.length, 1); assert.equal(oneTime.items.length, 1);
  assert.equal(plan.amount, principal); assert.equal(plan.amountUSD, multi ? 1 : 5);
  if (multi) {
    assert.equal(f.donations.size, 4); assert.equal(f.plans.size, 3);
    assert.deepEqual([...f.plans.values()].map(row => row.frequency), ["DAILY", "FRIDAY", "MONTHLY"]);
    assert.equal([...f.donations.values()].reduce((sum, row) => sum + row.totalAmount, 0), 4);
  }
  assert.equal(plan.items.length, 1); assert.equal(plan.items[0].amount, principal);
  const bankDependencies = { ...f.dependencies, crypto,
    "@/lib/donations/access-token": { withDonationToken: (url: string) => url },
    "next/server": { NextResponse: { ...next.NextResponse, redirect: (url: URL, status: number) => ({ status, location: String(url) }) } },
    "@/lib/donations/albaraka-checkout-mode": { albarakaCheckoutMode, isMixedRecurringCheckout },
    "@/lib/donations/mixed-cart": mixed,
    "@/lib/donations/authentication-recovery": { bankRequestsAuthentication },
    "@/lib/donations/albaraka-3d-verification": { albaraka3DLinkageError },
    "@/lib/donations/mongo-null": load("lib/donations/mongo-null.ts", {}),
    "@/lib/payment-public-origin": { paymentPublicOrigin: () => "https://fixture.invalid" },
    "@/lib/security/card-attempts": { checkCardAttempt: async () => ({ ok: true }) },
    "@/lib/exchange/convert": { normalizeCurrencyCode: (value: string) => value },
    "@/lib/donations/albaraka-settlement": f.settlement,
  };
  const initiate = load("app/api/albaraka/3d/initiate/route.ts", bankDependencies);
  const response = await initiate.POST(request({ donationId: first.id, securityMode: "2D", card: { number: "4242424242424242", expiry: "12/35", cvv: "123", holder: "Fixture" } }));
  assert.equal(response.status, 200);
  assert.equal(response.data.actionUrl, cfg.tdsUrl, "the first payment goes to the bank's 3D page even when 2D was asked for");
  assert.equal(bankPayloads.length, 0); assert.equal(first.paidAt, null);
  assert.equal((await f.albarakaWorker.chargeDueAlbarakaSubscriptions({ now: new Date(plan.nextBillingDate) })).scanned, 0, "a plan abandoned on the bank page is never billed");
  assert.ok(plan.paymentCardId); assert.equal(cards.get(plan.paymentCardId)!.cvc, "");
  assert.equal(first.providerRaw.albarakaRequest.mode, "3D");
  const sent = first.providerRaw.albarakaRequest;
  const answer: Record<string, string> = { TranType: "Sale", OrderId: sent.orderId, MerchantId: cfg.merchantNo, Amount: String(sent.amount), Currency: sent.currencyCode, MdStatus: verificationPassed ? "1" : "0", SecureTransactionId: "fixture-secure", CAVV: "fixture-cavv", ECI: "05", MD: "fixture-md" };
  answer.MacNew = albaraka.albarakaResponseMac(answer, cfg.encKey);
  const callback = load("app/api/albaraka/3d/callback/route.ts", bankDependencies);
  await callback.POST(new Request(`https://fixture.invalid/api/albaraka/3d/callback?donationId=${first.id}&locale=ar`, { method: "POST", body: new URLSearchParams(answer) }));
  assert.equal((await initiate.POST(request({ donationId: oneTime.id }))).status, 409, "linked one-time record cannot be paid independently");
  if (!verificationPassed) {
    assert.equal(first.paidAt, null); assert.equal(oneTime.paidAt, null);
    assert.equal(first.status, "FAILED"); assert.equal(oneTime.status, "FAILED");
    assert.equal(plan.status, "PAYMENT_FAILED");
    if (multi) assert.ok([...f.plans.values()].every(row => row.status === "PAYMENT_FAILED"));
    assert.equal((await f.albarakaWorker.chargeDueAlbarakaSubscriptions({ now: new Date(plan.nextBillingDate) })).scanned, 0);
    return;
  }
  if (multi) { assert.ok([...f.donations.values()].every(row => row.paidAt)); assert.ok([...f.plans.values()].every(row => row.paymentCardId && row.lastBillingDate)); }
  assert.ok(first.paidAt); assert.ok(oneTime.paidAt); assert.ok(plan.lastBillingDate); assert.equal(f.calls(), 1);
  assert.equal(first.paidAmount, principal); assert.equal(oneTime.paidAmount, onceAmount);
  assert.equal(bankTerminals[0], cfg.terminalNo); assert.equal(bankPayloads[0].IsTDSecureMerchant, "Y");
  assert.equal(Number(bankPayloads[0].Amount), combined * 100);
  await f.settlement.settleAlbarakaDonation(first.id, { ServiceResponseData: { ResponseCode: "00" } });
  assert.equal(f.calls(), 1, "settlement replay must not recapture");
  assert.equal(f.increments(), multi ? 4 : 2, "each disjoint project allocation is counted once");
  const due = new Date(plan.nextBillingDate);
  const runs = await Promise.all([f.albarakaWorker.chargeDueAlbarakaSubscriptions({ now: due }), f.albarakaWorker.chargeDueAlbarakaSubscriptions({ now: due })]);
  assert.equal(runs.reduce((n: number, run: Row) => n + run.charged.length, 0), 1);
  assert.equal(f.calls(), 2, "one signup capture plus exactly one renewal");
  assert.equal(bankTerminals[1], "fixture", "renewal must retain its separate recurring terminal");
  assert.equal(Number(bankPayloads[1].Amount), principal * 100);
  assert.equal(bankPayloads[1].IsTDSecureMerchant, "N");
  assert.equal(bankPayloads[1].CardInformationData.Cvc2, "", "renewal cannot carry a stored security code");
  assert.equal(bankPayloads[1].IsRecurring, "Y");
  const renewal = [...f.donations.values()].find(row => row.billingReason === "subscription_cycle")!;
  assert.equal(renewal.totalAmount, principal); assert.equal(renewal.items.length, 1); assert.equal(renewal.items[0].amount, principal);
  await f.albarakaWorker.chargeDueAlbarakaSubscriptions({ now: due });
  assert.equal(f.calls(), 2);
});
