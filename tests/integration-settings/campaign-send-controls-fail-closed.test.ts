import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

/**
 * The two DB-backed kill switches (global emergency stop, WhatsApp 24h daily
 * cap) must fail CLOSED  if the database read itself fails, that is not the
 * same as "checked, and it's not stopped" / "checked, 0 sent so far". A
 * transient Mongo error must never silently reopen sending capacity or make
 * an operator's "stop all campaigns" click ineffective for the batch that
 * happens to hit this code path at the wrong moment.
 */
type Module = {
  evaluateCampaignSendControls: (
    row: { channel: string; metadata: unknown },
  ) => Promise<{ ok: boolean; reason?: string; remainingDaily: number | null }>;
};

function loadIsolated(dependencies: Record<string, unknown>, env: Record<string, string> = {}): Module {
  const loaded = { exports: {} as Module };
  const source = ts.transpileModule(readFileSync("lib/communication/campaign-send-controls.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new vm.Script(source, { filename: "lib/communication/campaign-send-controls.ts" }).runInNewContext({
    module: loaded,
    exports: loaded.exports,
    process: { env },
    require: (name: string) => {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    },
  });
  return loaded.exports;
}

test("a failed emergency-stop read blocks sending (fails closed), not opens it", async () => {
  const dependencies = {
    "server-only": {},
    "@/lib/prisma": {
      prisma: {
        communicationGlobalControl: { findUnique: async () => { throw new Error("Mongo connection reset"); } },
        communicationDelivery: { count: async () => { throw new Error("must not be reached: emergency-stop check must short-circuit first"); } },
      },
    },
  };
  const module = loadIsolated(dependencies);
  const result = await module.evaluateCampaignSendControls({ channel: "EMAIL", metadata: {} });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "EMERGENCY_STOP");
});

test("a failed WhatsApp daily-cap read blocks sending (fails closed), not treats it as zero/uncapped", async () => {
  const dependencies = {
    "server-only": {},
    "@/lib/prisma": {
      prisma: {
        communicationGlobalControl: { findUnique: async () => null },
        communicationDelivery: { count: async () => { throw new Error("Mongo connection reset"); } },
      },
    },
  };
  const module = loadIsolated(dependencies);
  const result = await module.evaluateCampaignSendControls({
    channel: "WHATSAPP",
    metadata: { sendControls: { dailyCap: 500, dailyCapEnabled: true } },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "DAILY_CAP_REACHED");
  assert.equal(result.remainingDaily, 0);
});

test("when both reads succeed and nothing is stopped, sending still proceeds normally", async () => {
  const dependencies = {
    "server-only": {},
    "@/lib/prisma": {
      prisma: {
        communicationGlobalControl: { findUnique: async () => ({ emergencyStop: false }) },
        communicationDelivery: { count: async () => 10 },
      },
    },
  };
  const module = loadIsolated(dependencies);
  const result = await module.evaluateCampaignSendControls({
    channel: "WHATSAPP",
    metadata: { sendControls: { dailyCap: 500, dailyCapEnabled: true } },
  });
  assert.equal(result.ok, true);
  assert.equal(result.remainingDaily, 490);
});
