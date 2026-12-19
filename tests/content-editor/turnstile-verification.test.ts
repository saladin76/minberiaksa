import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";

/* `assert.equal` on the fields rather than `deepEqual` on the object: the module
   runs in a `vm` context, so its objects carry that context's prototypes and a
   strict deep comparison fails on identity alone. */

/**
 * `verifyTurnstileToken` guards the guest card checkout, so the cost of getting
 * it wrong is asymmetric: a token wrongly accepted lets one bot order through,
 * a token wrongly rejected stops a real donation. These cases pin down which
 * failures block and which fail open (vercel[bot] review on PR #432 found the
 * first version rejecting donors on a Cloudflare 5xx).
 */

type Module = {
  verifyTurnstileToken: (token: unknown, remoteIp?: string | null) => Promise<{ ok: boolean; reason?: string }>;
  turnstileConfigured: () => boolean;
};

function load(fetchImpl: typeof fetch, env: Record<string, string> = { TURNSTILE_SECRET_KEY: "test-secret" }): Module {
  const loaded = { exports: {} as Module };
  const source = ts.transpileModule(readFileSync("lib/site-security/turnstile.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const dependencies: Record<string, unknown> = { "server-only": {} };
  new vm.Script(source).runInNewContext({
    module: loaded,
    exports: loaded.exports,
    process: { env },
    require: (name: string) => dependencies[name],
    fetch: fetchImpl,
    AbortController,
    setTimeout,
    clearTimeout,
    URLSearchParams,
    console: { error: () => {} },
  });
  return loaded.exports;
}

const answer = (body: unknown, status = 200): typeof fetch =>
  (async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })) as unknown as typeof fetch;

test("a verified token passes", async () => {
  const { verifyTurnstileToken } = load(answer({ success: true }));
  assert.equal((await verifyTurnstileToken("a-real-looking-token")).ok, true);
});

test("a missing or too-short token is rejected without calling Cloudflare", async () => {
  let called = false;
  const { verifyTurnstileToken } = load((async () => { called = true; throw new Error("should not be called"); }) as unknown as typeof fetch);
  for (const bad of [undefined, null, "", "   ", "short", 42, {}]) {
    const result = await verifyTurnstileToken(bad);
    assert.equal(result.ok, false, `expected ${JSON.stringify(bad)} to be rejected`);
    assert.equal(result.reason, "missing_token");
  }
  assert.equal(called, false);
});

test("a visitor-side failure blocks: a bad token, and a replayed one", async () => {
  for (const code of ["invalid-input-response", "missing-input-response", "bad-request", "timeout-or-duplicate"]) {
    const { verifyTurnstileToken } = load(answer({ success: false, "error-codes": [code] }));
    const result = await verifyTurnstileToken("a-real-looking-token");
    assert.equal(result.ok, false, `expected ${code} to block`);
    assert.equal(result.reason, "invalid_token");
  }
});

test("a 4xx or 429 from siteverify blocks: an attacker must not be able to open the gate", async () => {
  // An oversized or malformed token can draw a 400/413. Reading that as a pass
  // would let a bot through the gate by sending junk (PR #432 review).
  // 429 is in this list deliberately: rate limiting follows our own call volume,
  // which under this attack is the bot's, so a bot could flood until siteverify
  // answers 429 and the gate opened for everyone (PR #432, second review).
  for (const status of [400, 403, 404, 413, 422, 429]) {
    const { verifyTurnstileToken } = load(answer("<html>bad request</html>", status));
    const result = await verifyTurnstileToken("a-real-looking-token");
    assert.equal(result.ok, false, `expected HTTP ${status} to block`);
    assert.equal(result.reason, "invalid_token");
  }
});

test("an oversized token is refused without calling Cloudflare", async () => {
  let called = false;
  const { verifyTurnstileToken } = load((async () => { called = true; throw new Error("should not be called"); }) as unknown as typeof fetch);
  const result = await verifyTurnstileToken("x".repeat(2049));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "invalid_token");
  assert.equal(called, false);
});

test("Cloudflare's own trouble fails open rather than stopping donations", async () => {
  // A 5xx, an unparsable body, a Cloudflare internal error, and our own
  // misconfigured secret: none of these are the donor's fault.
  const cases: Array<[string, typeof fetch]> = [
    ["HTTP 500", answer("<html>bad gateway</html>", 500)],
    ["HTTP 502", answer("", 502)],
    ["HTTP 503", answer("", 503)],
    ["unparsable body", (async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("not json"); } })) as unknown as typeof fetch],
    ["internal-error", answer({ success: false, "error-codes": ["internal-error"] })],
    ["invalid-input-secret", answer({ success: false, "error-codes": ["invalid-input-secret"] })],
    ["missing-input-secret", answer({ success: false, "error-codes": ["missing-input-secret"] })],
    ["network failure", (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch],
  ];
  for (const [label, impl] of cases) {
    const { verifyTurnstileToken } = load(impl);
    assert.equal((await verifyTurnstileToken("a-real-looking-token")).ok, true, `expected ${label} to fail open`);
  }
});

test("with no secret configured nothing is checked and nothing is blocked", async () => {
  let called = false;
  const { verifyTurnstileToken, turnstileConfigured } = load(
    (async () => { called = true; throw new Error("should not be called"); }) as unknown as typeof fetch,
    {},
  );
  assert.equal(turnstileConfigured(), false);
  // Even a request with no token at all passes while the key is unset, so the
  // change ships inert until the owner adds it.
  assert.equal((await verifyTurnstileToken(undefined)).ok, true);
  assert.equal(called, false);
});
