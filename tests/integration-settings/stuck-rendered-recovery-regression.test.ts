import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import vm from "node:vm";

/**
 * Task #28: a hard process crash between creating a communicationDelivery row at status
 * "RENDERED" and marking its terminal outcome (SENT/FAILED/SKIPPED) strands that row at
 * RENDERED forever. PROCESSED_STATUSES correctly excludes it from ever being resent, but
 * RETRYABLE_STATUSES (["FAILED", "SKIPPED"]) never included RENDERED either, so these rows
 * were invisible to every retry list and button. recoverStuckRenderedDeliveries sweeps old
 * RENDERED rows (default threshold 20 minutes, comfortably past the campaign executor's
 * 3.5-minute run budget and 5-minute lease) and flips them to FAILED with a distinguishing
 * errorMessage, making them show up through the existing retry machinery without widening
 * RETRYABLE_STATUSES itself.
 */

function load<T>(file: string, dependencies: Record<string, unknown>) {
  const loaded = { exports: {} as T };
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new vm.Script(code).runInNewContext({
    module: loaded, exports: loaded.exports, Date, Map, Set, console: { ...console, error() {} },
    process: { env: { DATABASE_URL: "fixture" } },
    require: (name: string) => {
      if (!(name in dependencies)) throw new Error("Unexpected dependency: " + name);
      return dependencies[name];
    },
  });
  return loaded.exports;
}

type Row = { id: string; status: string; createdAt: Date };

function fixture(rows: Row[]) {
  const updateManyCalls: Array<{ where: unknown; data: unknown }> = [];
  const byId = new Map(rows.map((r) => [r.id, { ...r }]));
  const prisma = {
    communicationDelivery: {
      findMany: async (args: { where: { status: string; createdAt: { lt: Date } }; take: number }) => {
        return [...byId.values()]
          .filter((r) => r.status === args.where.status && r.createdAt < args.where.createdAt.lt)
          .slice(0, args.take)
          .map((r) => ({ id: r.id }));
      },
      updateMany: async (args: { where: { id: string; status: string }; data: { status: string } }) => {
        updateManyCalls.push({ where: args.where, data: args.data });
        const row = byId.get(args.where.id);
        if (!row || row.status !== args.where.status) return { count: 0 };
        row.status = args.data.status;
        return { count: 1 };
      },
    },
  };
  return { prisma, updateManyCalls, byId };
}

type StuckModule = {
  recoverStuckRenderedDeliveries: (opts?: { olderThanMs?: number; limit?: number }) => Promise<{ scanned: number; recovered: string[] }>;
  STUCK_RENDERED_ERROR_MESSAGE: string;
};

function loadModule(f: ReturnType<typeof fixture>) {
  return load<StuckModule>("lib/communication/stuck-delivery-recovery.ts", { "@/lib/prisma": { prisma: f.prisma } });
}

test("the recovery error message is treated as an uncertain outcome by the retry guard, not a safely-retryable failure", () => {
  // A process crash that stranded the row at RENDERED could have happened either before
  // or after the provider actually accepted the message  flipping it to FAILED here says
  // nothing about which. checkRetryRecipient (retry-recipient-guard.ts) already refuses to
  // retry SEND_THREW/NETWORK_ERROR/TIMEOUT/HTTP_5xx for exactly that reason, reporting
  // DELIVERY_OUTCOME_UNCERTAIN instead of resending blindly; this pins that the recovered
  // row's own error message carries that same prefix, so it gets that guard too rather
  // than looking like an ordinary failure that is safe to retry.
  const guardSource = readFileSync("lib/communication/retry-recipient-guard.ts", "utf8");
  const match = guardSource.match(/\/\^\(([^)]+)\)\(\?:\\b\|:\)\//);
  assert.ok(match, "expected checkRetryRecipient's uncertain-outcome prefix regex");
  const prefixPattern = new RegExp(`^(${match![1]})(?:\\b|:)`);
  const { STUCK_RENDERED_ERROR_MESSAGE } = load<{ STUCK_RENDERED_ERROR_MESSAGE: string }>(
    "lib/communication/stuck-delivery-recovery.ts", { "@/lib/prisma": { prisma: {} } },
  );
  assert.match(STUCK_RENDERED_ERROR_MESSAGE, prefixPattern);
});

test("a RENDERED row older than the threshold is flipped to FAILED with the distinguishing error message", async () => {
  const old = new Date(Date.now() - 30 * 60 * 1000);
  const f = fixture([{ id: "d1", status: "RENDERED", createdAt: old }]);
  const mod = loadModule(f);
  const result = await mod.recoverStuckRenderedDeliveries();
  assert.equal(result.scanned, 1);
  assert.equal(JSON.stringify(result.recovered), JSON.stringify(["d1"]));
  assert.equal(f.byId.get("d1")?.status, "FAILED");
  assert.equal(f.updateManyCalls[0].data && (f.updateManyCalls[0].data as { errorMessage: string }).errorMessage, mod.STUCK_RENDERED_ERROR_MESSAGE);
});

test("a RENDERED row younger than the threshold is left untouched", async () => {
  const recent = new Date(Date.now() - 2 * 60 * 1000);
  const f = fixture([{ id: "d1", status: "RENDERED", createdAt: recent }]);
  const mod = loadModule(f);
  const result = await mod.recoverStuckRenderedDeliveries();
  assert.equal(result.scanned, 0);
  assert.equal(JSON.stringify(result.recovered), JSON.stringify([]));
  assert.equal(f.byId.get("d1")?.status, "RENDERED");
});

test("a row already SENT, FAILED, or SKIPPED is never scanned or touched", async () => {
  const old = new Date(Date.now() - 30 * 60 * 1000);
  const f = fixture([
    { id: "sent", status: "SENT", createdAt: old },
    { id: "failed", status: "FAILED", createdAt: old },
    { id: "skipped", status: "SKIPPED", createdAt: old },
  ]);
  const mod = loadModule(f);
  const result = await mod.recoverStuckRenderedDeliveries();
  assert.equal(result.scanned, 0);
  assert.equal(JSON.stringify(result.recovered), JSON.stringify([]));
});

test("a custom olderThanMs threshold is respected", async () => {
  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000);
  const f = fixture([{ id: "d1", status: "RENDERED", createdAt: fiveMinAgo }]);
  const mod = loadModule(f);
  // default threshold (20 min) would not catch this; a 2-minute threshold should.
  const untouched = await mod.recoverStuckRenderedDeliveries();
  assert.equal(JSON.stringify(untouched.recovered), JSON.stringify([]));
  const caught = await mod.recoverStuckRenderedDeliveries({ olderThanMs: 2 * 60 * 1000 });
  assert.equal(JSON.stringify(caught.recovered), JSON.stringify(["d1"]));
});

test("a row that transitions out of RENDERED between the scan and the write is never clobbered", async () => {
  const old = new Date(Date.now() - 30 * 60 * 1000);
  const f = fixture([{ id: "d1", status: "RENDERED", createdAt: old }]);
  // Simulate a legitimate concurrent writer completing the send right after the scan,
  // before the sweep's own guarded updateMany runs.
  const realFindMany = f.prisma.communicationDelivery.findMany;
  f.prisma.communicationDelivery.findMany = async (args: Parameters<typeof realFindMany>[0]) => {
    const found = await realFindMany(args);
    f.byId.get("d1")!.status = "SENT";
    return found;
  };
  const mod = loadModule(f);
  const result = await mod.recoverStuckRenderedDeliveries();
  assert.equal(result.scanned, 1);
  assert.equal(JSON.stringify(result.recovered), JSON.stringify([]));
  assert.equal(f.byId.get("d1")?.status, "SENT");
});

test("multiple stuck rows are all recovered, each independently guarded", async () => {
  const old = new Date(Date.now() - 45 * 60 * 1000);
  const f = fixture([
    { id: "d1", status: "RENDERED", createdAt: old },
    { id: "d2", status: "RENDERED", createdAt: old },
    { id: "d3", status: "RENDERED", createdAt: old },
  ]);
  const mod = loadModule(f);
  const result = await mod.recoverStuckRenderedDeliveries();
  assert.equal(result.scanned, 3);
  assert.equal(JSON.stringify(result.recovered.sort()), JSON.stringify(["d1", "d2", "d3"]));
});

test("without DATABASE_URL the sweep is a safe no-op", async () => {
  const old = new Date(Date.now() - 30 * 60 * 1000);
  const f = fixture([{ id: "d1", status: "RENDERED", createdAt: old }]);
  const loaded = { exports: {} as StuckModule };
  const code = ts.transpileModule(readFileSync("lib/communication/stuck-delivery-recovery.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new vm.Script(code).runInNewContext({
    module: loaded, exports: loaded.exports, Date, Map, Set, console: { ...console, error() {} },
    process: { env: {} }, // no DATABASE_URL
    require: (name: string) => {
      if (name !== "@/lib/prisma") throw new Error("Unexpected dependency: " + name);
      return { prisma: f.prisma };
    },
  });
  const result = await loaded.exports.recoverStuckRenderedDeliveries();
  assert.equal(JSON.stringify(result), JSON.stringify({ scanned: 0, recovered: [] }));
  assert.equal(f.byId.get("d1")?.status, "RENDERED");
});
