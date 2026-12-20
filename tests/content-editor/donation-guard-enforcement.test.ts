import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";

/**
 * The guard decides whether a real donation is refused, so the ways *through* it
 * matter as much as the ways it stops someone. These run the module itself rather
 * than reading its source: every case below is a donor who must get through, or an
 * abuser who must not.
 */

type Guard = {
  checkDonationGuard: (request: unknown, ctx: Record<string, unknown>) => Promise<{ response: { status: number; body: Record<string, unknown> } | null; keys: unknown[] | null }>;
};

const SECRET = "x".repeat(32);
const HOUR = 3600_000;

type Options = {
  mode?: string;
  /** Unpaid attempts this key already has in the window. */
  unpaid?: number;
  /** An existing case for the key, as evaluateKey would read it. */
  openCase?: Record<string, unknown> | null;
  /** Attempt rows older than this are not counted for the key (an admin release). */
  releasedAt?: number;
  trustedCookie?: boolean;
  paidDonationForUser?: boolean;
  knownContact?: boolean;
  /** When the recorded attempts happened. Defaults to now. */
  attemptsAt?: number;
  secret?: string;
};

function load(opts: Options = {}): Guard {
  const loaded = { exports: {} as Guard };
  const code = ts.transpileModule(readFileSync("lib/site-security/donation-guard.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const unpaidIds = Array.from({ length: opts.unpaid ?? 0 }, (_, i) => "a".repeat(23) + String(i % 10));

  const runCommandRaw = async (cmd: Record<string, unknown>) => {
    if (cmd.find === "DonationGuardSettings") return { cursor: { firstBatch: [{ mode: opts.mode ?? "ENFORCE" }] } };
    if (cmd.find === "DonationGuardCase") {
      const row = opts.openCase || (opts.releasedAt ? {} : null);
      return { cursor: { firstBatch: row ? [{ ...row, ...(opts.releasedAt ? { releasedAt: opts.releasedAt } : {}) }] : [] } };
    }
    if (cmd.find === "DonationGuardAttempt") {
      /* The real collection filters on `at >= from`; the attempts here all predate
         a release, so a floor above them must return nothing. */
      const from = Number((cmd.filter as { at?: { $gte?: number } })?.at?.$gte ?? 0);
      const attemptsAt = opts.attemptsAt ?? Date.now();
      const visible = attemptsAt >= from ? unpaidIds : [];
      return { cursor: { firstBatch: visible.length ? [{ donationIds: visible }] : [] } };
    }
    return { ok: 1 };
  };

  const dependencies: Record<string, unknown> = {
    "server-only": {},
    "node:crypto": require("node:crypto"),
    "next/server": {
      NextResponse: { json: (body: Record<string, unknown>, init?: { status?: number }) => ({ status: init?.status ?? 200, body }) },
    },
    "@prisma/client": {},
    "@/lib/prisma": {
      prisma: {
        $runCommandRaw: runCommandRaw,
        // Every id handed back is unpaid, so `unpaidSince` returns the full count.
        donation: {
          count: async () => 0,
          findFirst: async () => (opts.paidDonationForUser || opts.knownContact ? { id: "d".repeat(24) } : null),
        },
        user: {
          findUnique: async () => (opts.knownContact ? { id: "u".repeat(24) } : null),
          findMany: async () => (opts.knownContact ? [{ id: "u".repeat(24) }] : []),
        },
      },
    },
    "@/lib/site-security/policy": { securityClientIp: () => "203.0.113.9" },
    "@/lib/site-security/donation-guard-policy": require("../../lib/site-security/donation-guard-policy"),
    "@/lib/site-security/donation-trust": { TRUST_COOKIE: "mdg_trust", verifyTrustMark: () => Boolean(opts.trustedCookie) },
  };

  new vm.Script(code).runInNewContext({
    module: loaded, exports: loaded.exports, console: { error: () => {} },
    process: { env: { DONATION_ABUSE_HASH_SECRET: opts.secret ?? SECRET } },
    require: (name: string) => { if (!(name in dependencies)) throw Error("Unexpected import " + name); return dependencies[name]; },
    setTimeout, clearTimeout, Promise, Date, Math,
  });
  return loaded.exports;
}

const request = { cookies: { get: () => undefined } };
const guest = { paymentMethod: "CARD", userId: null, email: "someone@example.org", phone: "905551112233", deviceId: "device-abcdef123456" };

test("an ordinary guest card donation is not touched", async () => {
  const { checkDonationGuard } = load({ unpaid: 0 });
  const result = await checkDonationGuard(request, guest);
  assert.equal(result.response, null);
  assert.ok(result.keys && result.keys.length > 0, "the attempt is still counted for next time");
});

test("past the threshold a guest is frozen, and told when to come back", async () => {
  const { checkDonationGuard } = load({ unpaid: 6 });
  const result = await checkDonationGuard(request, guest);
  assert.ok(result.response, "the donation is refused");
  assert.equal(result.response.status, 429);
  assert.equal(result.response.body.code, "DONATION_FROZEN");
  assert.ok(result.response.body.retryAt, "a freeze says when it lifts");
});

test("a key already blocked stays blocked, with no invented retry time", async () => {
  const { checkDonationGuard } = load({
    openCase: { phase: "BLOCKED", cooldownUntil: Date.now() - HOUR, probationSince: Date.now() - HOUR, blockedAt: Date.now() - HOUR },
  });
  const result = await checkDonationGuard(request, guest);
  assert.ok(result.response);
  assert.equal(result.response.body.code, "DONATION_BLOCKED");
  assert.equal(result.response.body.retryAt, undefined, "only a person ends a block, so there is no time to give");
});

test("MONITOR records the same decision but never refuses the donation", async () => {
  const { checkDonationGuard } = load({ mode: "MONITOR", unpaid: 20 });
  const result = await checkDonationGuard(request, guest);
  assert.equal(result.response, null, "monitoring must cost nothing");
  assert.ok(result.keys && result.keys.length > 0);
});

test("the ways through: OFF, no secret, a trusted browser, a signed-in previous donor", async () => {
  const through: Array<[string, Options, Record<string, unknown>]> = [
    ["mode OFF", { mode: "OFF", unpaid: 50 }, guest],
    ["no secret configured", { secret: "", unpaid: 50 }, guest],
    ["a browser that donated before", { unpaid: 50, trustedCookie: true }, guest],
    ["a signed-in donor with a paid donation", { unpaid: 50, paidDonationForUser: true }, { ...guest, userId: "f".repeat(24) }],
  ];
  for (const [label, opts, ctx] of through) {
    const { checkDonationGuard } = load(opts);
    const result = await checkDonationGuard(request, ctx);
    assert.equal(result.response, null, `${label} must not be refused`);
  }
});

test("a non-card donation is never evaluated at all", async () => {
  for (const paymentMethod of ["BANK_TRANSFER", "PAYPAL"]) {
    const { checkDonationGuard } = load({ unpaid: 50 });
    const result = await checkDonationGuard(request, { ...guest, paymentMethod });
    assert.equal(result.response, null, paymentMethod + " is outside the guard");
    assert.equal(result.keys, null);
  }
});

test("a released key starts counting from the release, so the donor is not re-frozen at once", async () => {
  // The whole point of releasing. The attempts that caused the freeze are still
  // inside the 30-minute window; without a floor the next try re-freezes instantly
  // and the release means nothing (PR #434 review).
  const now = Date.now();
  const { checkDonationGuard } = load({ unpaid: 10, attemptsAt: now - 5 * 60_000, releasedAt: now - 60_000 });
  const result = await checkDonationGuard(request, guest);
  assert.equal(result.response, null, "a released donor gets a real second chance");
});

test("a release forgives the past, not the future: fresh failures still freeze", async () => {
  const now = Date.now();
  const { checkDonationGuard } = load({ unpaid: 10, attemptsAt: now, releasedAt: now - 60_000 });
  const result = await checkDonationGuard(request, guest);
  assert.ok(result.response, "attempts made after the release still count");
  assert.equal(result.response.body.code, "DONATION_FROZEN");
});
