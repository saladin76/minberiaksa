import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import vm from "node:vm";
import crypto from "node:crypto";

/**
 * Task #29(a): an "unconfigured" Meta WhatsApp webhook (no APP_SECRET/WEBHOOK_VERIFY_TOKEN set
 * yet) used to be accepted with NO signature check at all whenever NODE_ENV wasn't literally
 * "production" — which a built app run anywhere other than `next dev` (a staging box, a
 * differently-configured server) reports far more often than "nobody else can reach this".
 * unsignedWebhooksAllowed() now also requires an explicit ALLOW_UNSIGNED_WEBHOOKS=true opt-in,
 * so nothing is open by default just because NODE_ENV isn't "production".
 */

type RuntimeConfig = { configured: true; values: { appSecret: string; verifyToken: string } } | { configured: false; reason?: string };
type WebhooksModule = {
  unsignedWebhooksAllowed: () => boolean;
  verifyWebhookSignature: (rawBody: string, signatureHeader: string | null, runtime?: RuntimeConfig) => Promise<"valid" | "invalid" | "unconfigured" | "error">;
  verifyWebhookChallenge: (mode: string | null, token: string | null, challenge: string | null, runtime?: RuntimeConfig) => Promise<string | null>;
};

function loadModule(dependencyOverrides: Record<string, unknown> = {}, env: Record<string, string | undefined> = {}) {
  const loaded = { exports: {} as WebhooksModule };
  const code = ts.transpileModule(readFileSync("lib/communication/providers/meta-whatsapp/webhooks.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const dependencies: Record<string, unknown> = {
    "node:crypto": crypto,
    "../../runtime-config": { getActiveMetaWebhookConfig: async () => ({ configured: false }) },
    "./errors": { scrubSecrets: (s: string) => s },
    ...dependencyOverrides,
  };
  new vm.Script(code).runInNewContext({
    module: loaded, exports: loaded.exports, Buffer, console: { ...console, error() {} },
    process: { env },
    require: (name: string) => {
      if (!(name in dependencies)) throw new Error("Unexpected dependency: " + name);
      return dependencies[name];
    },
  });
  return loaded.exports;
}

function loadWithEnv(env: Record<string, string | undefined>) {
  return loadModule({}, env);
}

test("production never allows unsigned webhooks, even with the opt-in flag set", () => {
  const mod = loadWithEnv({ NODE_ENV: "production", ALLOW_UNSIGNED_WEBHOOKS: "true" });
  assert.equal(mod.unsignedWebhooksAllowed(), false);
});

test("a non-production environment WITHOUT the explicit opt-in flag is never allowed (the closed gap)", () => {
  for (const nodeEnv of ["development", "test", "staging", undefined]) {
    const mod = loadWithEnv({ NODE_ENV: nodeEnv });
    assert.equal(mod.unsignedWebhooksAllowed(), false, `NODE_ENV=${nodeEnv} must not bypass signature verification by itself`);
  }
});

test("a non-production environment WITH the explicit opt-in flag set to true is allowed", () => {
  const mod = loadWithEnv({ NODE_ENV: "development", ALLOW_UNSIGNED_WEBHOOKS: "true" });
  assert.equal(mod.unsignedWebhooksAllowed(), true);
});

test("the opt-in flag must be the exact string \"true\"  any other value stays closed", () => {
  for (const value of ["1", "yes", "True", ""]) {
    const mod = loadWithEnv({ NODE_ENV: "development", ALLOW_UNSIGNED_WEBHOOKS: value });
    assert.equal(mod.unsignedWebhooksAllowed(), false, `ALLOW_UNSIGNED_WEBHOOKS=${JSON.stringify(value)} must not bypass`);
  }
});

/**
 * Task #29(c) re-verify: the core HMAC comparison in verifyWebhookSignature/verifyWebhookChallenge
 * had no direct test coverage at all before this  only the "unconfigured" bypass above did. Both
 * functions accept an optional runtime config, so they can be exercised directly without going
 * through the integration-settings database layer.
 */
const APP_SECRET = "test-app-secret";
const VERIFY_TOKEN = "test-verify-token";
const configured: RuntimeConfig = { configured: true, values: { appSecret: APP_SECRET, verifyToken: VERIFY_TOKEN } };

function sign(body: string): string {
  return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body, "utf8").digest("hex");
}

test("a correctly signed body verifies as valid", async () => {
  const mod = loadModule();
  const body = JSON.stringify({ hello: "world" });
  assert.equal(await mod.verifyWebhookSignature(body, sign(body), configured), "valid");
});

test("a tampered body with the original (now stale) signature is rejected as invalid", async () => {
  const mod = loadModule();
  const original = JSON.stringify({ hello: "world" });
  const tampered = JSON.stringify({ hello: "world!!" });
  assert.equal(await mod.verifyWebhookSignature(tampered, sign(original), configured), "invalid");
});

test("a signature signed with the wrong app secret is rejected as invalid", async () => {
  const mod = loadModule();
  const body = JSON.stringify({ hello: "world" });
  const wrongSecretSignature = "sha256=" + crypto.createHmac("sha256", "wrong-secret").update(body, "utf8").digest("hex");
  assert.equal(await mod.verifyWebhookSignature(body, wrongSecretSignature, configured), "invalid");
});

test("a missing signature header is rejected as invalid, not silently accepted", async () => {
  const mod = loadModule();
  assert.equal(await mod.verifyWebhookSignature("{}", null, configured), "invalid");
});

test("a header missing the sha256= prefix is rejected as invalid", async () => {
  const mod = loadModule();
  const body = "{}";
  const bareHex = crypto.createHmac("sha256", APP_SECRET).update(body, "utf8").digest("hex");
  assert.equal(await mod.verifyWebhookSignature(body, bareHex, configured), "invalid");
});

test("a database/decryption failure is reported as error, distinct from an invalid signature", async () => {
  const mod = loadModule({
    "../../runtime-config": { getActiveMetaWebhookConfig: async () => ({ configured: false, reason: "INTEGRATION_DECRYPTION_FAILED" }) },
  });
  assert.equal(await mod.verifyWebhookSignature("{}", sign("{}")), "error");
});

test("the verify-token challenge only echoes the challenge back for the exact configured token", async () => {
  const mod = loadModule();
  assert.equal(await mod.verifyWebhookChallenge("subscribe", VERIFY_TOKEN, "echo-me", configured), "echo-me");
  assert.equal(await mod.verifyWebhookChallenge("subscribe", "wrong-token", "echo-me", configured), null);
  assert.equal(await mod.verifyWebhookChallenge("unsubscribe", VERIFY_TOKEN, "echo-me", configured), null);
  assert.equal(await mod.verifyWebhookChallenge("subscribe", VERIFY_TOKEN, null, configured), null);
});
