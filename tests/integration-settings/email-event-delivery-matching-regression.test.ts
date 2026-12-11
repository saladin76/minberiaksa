import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import vm from "node:vm";

/**
 * Task #29(c) re-verify: processElasticEmailEvents (lib/communication/email-webhook-service.ts) is
 * the function that actually matches an incoming Elastic Email event to a stored delivery row and
 * decides what happens to it  by providerMessageId, with duplicate/idempotency handling, consent
 * suppression applied even when unmatched, a forward-only status guard, and campaign counter
 * recomputation. Its building blocks (normalization, status ranking, idempotency keys) already had
 * tests in elastic-email.test.ts, but the function wiring them together had none. This file covers it.
 */

function load<T>(dependencies: Record<string, unknown>) {
  const loaded = { exports: {} as T };
  const code = ts.transpileModule(readFileSync("lib/communication/email-webhook-service.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new vm.Script(code).runInNewContext({
    module: loaded, exports: loaded.exports, Date, Set, console: { ...console, error() {} },
    process: { env: { DATABASE_URL: "fixture" } },
    require: (name: string) => {
      if (!(name in dependencies)) throw new Error("Unexpected dependency: " + name);
      return dependencies[name];
    },
  });
  return loaded.exports;
}

type NormalizedEmailEvent = {
  providerMessageId: string;
  eventType: string;
  recipient: string;
  status: "SENT" | "DELIVERED" | "OPENED" | "CLICKED" | "FAILED" | "BOUNCED" | "UNSUBSCRIBED";
  errorMessage: string | null;
  occurredAt: string;
  idempotencyKey: string;
  suppression: "none" | "unsubscribe" | "complaint" | "hard-bounce";
};

type ServiceModule = {
  processElasticEmailEvents: (events: NormalizedEmailEvent[]) => Promise<{
    received: number; processed: number; duplicates: number;
    deliveryUpdates: number; unmatched: number; campaignUpdates: number; suppressed: number;
  }>;
};

function event(overrides: Partial<NormalizedEmailEvent> = {}): NormalizedEmailEvent {
  return {
    providerMessageId: "msg-1",
    eventType: "Delivered",
    recipient: "donor@example.test",
    status: "DELIVERED",
    errorMessage: null,
    occurredAt: "2026-12-10T00:00:00Z",
    idempotencyKey: "key-1",
    suppression: "none",
    ...overrides,
  };
}

function fixture(opts: {
  deliveries?: Record<string, { id: string; status: string; campaignId: string | null }>;
  existingEventKeys?: Set<string>;
} = {}) {
  const deliveries = opts.deliveries ?? {};
  const existingEventKeys = opts.existingEventKeys ?? new Set<string>();
  const createdEvents: Array<{ idempotencyKey: string }> = [];
  const markCalls: Array<{ id: string; status: string }> = [];
  const suppressCalls: Array<{ recipient: string; reason: string }> = [];
  let recomputeCalledWith: string[] | null = null;

  const prisma = {
    communicationDelivery: {
      findFirst: async (args: { where: { providerMessageId: string } }) => {
        const row = deliveries[args.where.providerMessageId];
        return row ? { id: row.id, status: row.status, campaignId: row.campaignId } : null;
      },
    },
    communicationProviderEvent: {
      findFirst: async (args: { where: { idempotencyKey: string } }) => {
        return existingEventKeys.has(args.where.idempotencyKey) ? { id: "existing" } : null;
      },
      create: async (args: { data: { idempotencyKey: string } }) => {
        existingEventKeys.add(args.data.idempotencyKey);
        createdEvents.push({ idempotencyKey: args.data.idempotencyKey });
        return {};
      },
    },
  };

  const mod = load<ServiceModule>({
    "@/lib/prisma": { prisma },
    "./delivery-log-service": {
      markDeliveryStatus: async (id: string, status: string) => {
        markCalls.push({ id, status });
        return { ok: true };
      },
    },
    "./delivery-status-progress": {
      shouldApplyDeliveryStatus: (current: string | null, next: string) => current !== next,
    },
    "./campaign-counter-service": {
      recomputeCampaignCountersFor: async (ids: Iterable<string>) => {
        recomputeCalledWith = [...ids];
        return recomputeCalledWith.length;
      },
    },
    "./email-suppression": {
      suppressEmailRecipient: async (recipient: string, reason: string) => {
        suppressCalls.push({ recipient, reason });
        return { applied: true };
      },
    },
  });

  return { mod, createdEvents, markCalls, suppressCalls, recomputeCalledWith: () => recomputeCalledWith };
}

test("an event matching a stored delivery by providerMessageId updates that delivery and recomputes its campaign", async () => {
  const f = fixture({ deliveries: { "msg-1": { id: "delivery-1", status: "SENT", campaignId: "campaign-1" } } });
  const summary = await f.mod.processElasticEmailEvents([event()]);
  assert.equal(summary.processed, 1);
  assert.equal(summary.deliveryUpdates, 1);
  assert.equal(summary.unmatched, 0);
  assert.deepEqual(f.markCalls, [{ id: "delivery-1", status: "DELIVERED" }]);
  assert.deepEqual(f.recomputeCalledWith(), ["campaign-1"]);
});

test("an event whose providerMessageId matches no delivery is counted unmatched, not silently dropped", async () => {
  const f = fixture({ deliveries: {} });
  const summary = await f.mod.processElasticEmailEvents([event({ providerMessageId: "nobody-sent-this" })]);
  assert.equal(summary.processed, 1);
  assert.equal(summary.unmatched, 1);
  assert.equal(summary.deliveryUpdates, 0);
  assert.deepEqual(f.markCalls, []);
});

test("a duplicate event (same idempotency key) is never reprocessed", async () => {
  const f = fixture({
    deliveries: { "msg-1": { id: "delivery-1", status: "SENT", campaignId: null } },
    existingEventKeys: new Set(["key-1"]),
  });
  const summary = await f.mod.processElasticEmailEvents([event()]);
  assert.equal(summary.duplicates, 1);
  assert.equal(summary.processed, 0);
  assert.deepEqual(f.markCalls, []);
});

test("consent suppression is applied even when the event matches no delivery row", async () => {
  const f = fixture({ deliveries: {} });
  const summary = await f.mod.processElasticEmailEvents([
    event({ providerMessageId: "unmatched", status: "UNSUBSCRIBED", suppression: "unsubscribe", idempotencyKey: "key-unsub" }),
  ]);
  assert.equal(summary.suppressed, 1);
  assert.equal(summary.unmatched, 1);
  assert.deepEqual(f.suppressCalls, [{ recipient: "donor@example.test", reason: "unsubscribe" }]);
});

test("a stale/out-of-order event that the forward-only guard rejects updates no delivery and recomputes no campaign", async () => {
  // Simulates shouldApplyDeliveryStatus refusing a downgrade (CLICKED already reached, a late SENT must not apply).
  const f2 = (() => {
    const markCalls: Array<{ id: string; status: string }> = [];
    let recomputeCalledWith: string[] | null = null;
    const mod = load<ServiceModule>({
      "@/lib/prisma": {
        prisma: {
          communicationDelivery: { findFirst: async () => ({ id: "delivery-1", status: "CLICKED", campaignId: "campaign-1" }) },
          communicationProviderEvent: { findFirst: async () => null, create: async () => ({}) },
        },
      },
      "./delivery-log-service": { markDeliveryStatus: async (id: string, status: string) => { markCalls.push({ id, status }); return { ok: true }; } },
      "./delivery-status-progress": { shouldApplyDeliveryStatus: () => false },
      "./campaign-counter-service": { recomputeCampaignCountersFor: async (ids: Iterable<string>) => { recomputeCalledWith = [...ids]; return 0; } },
      "./email-suppression": { suppressEmailRecipient: async () => ({ applied: false }) },
    });
    return { mod, markCalls, recomputeCalledWith: () => recomputeCalledWith };
  })();
  const summary = await f2.mod.processElasticEmailEvents([event({ status: "SENT" })]);
  assert.equal(summary.deliveryUpdates, 0);
  assert.deepEqual(f2.markCalls, []);
  assert.deepEqual(f2.recomputeCalledWith(), []);
});

test("without DATABASE_URL the processor is a safe no-op", async () => {
  const loaded = { exports: {} as ServiceModule };
  const code = ts.transpileModule(readFileSync("lib/communication/email-webhook-service.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new vm.Script(code).runInNewContext({
    module: loaded, exports: loaded.exports, Date, Set, console: { ...console, error() {} },
    process: { env: {} },
    require: (name: string) => {
      const deps: Record<string, unknown> = {
        "@/lib/prisma": { prisma: {} },
        "./delivery-log-service": { markDeliveryStatus: async () => ({ ok: true }) },
        "./delivery-status-progress": { shouldApplyDeliveryStatus: () => true },
        "./campaign-counter-service": { recomputeCampaignCountersFor: async () => 0 },
        "./email-suppression": { suppressEmailRecipient: async () => ({ applied: false }) },
      };
      if (!(name in deps)) throw new Error("Unexpected dependency: " + name);
      return deps[name];
    },
  });
  const summary = await loaded.exports.processElasticEmailEvents([event()]);
  assert.equal(summary.processed, 0);
  assert.equal(summary.received, 1);
});
