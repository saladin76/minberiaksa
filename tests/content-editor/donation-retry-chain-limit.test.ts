import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";

/**
 * POST /api/donations/[id]/retry clones a failed order into a fresh one and
 * hands back the clone's own access token. Without a ceiling, one cleared
 * Turnstile check buys unlimited card attempts: fail a card, retry, fail,
 * retry (raised on PR #432 while a card-testing bot was hitting the site).
 * These cases pin the ceiling down, and pin down that an ordinary first retry
 * still goes through.
 */

type Route = { POST: (req: unknown, ctx: { params: Promise<{ id: string }> }) => Promise<{ status: number; body: Record<string, unknown> }> };

const ID = "a".repeat(24);
const DONOR = "d".repeat(24);

function load(source: Record<string, unknown>, created: Record<string, unknown>[], chainCount = 0, trace: string[] = []): Route {
  const loaded = { exports: {} as Route };
  const code = ts.transpileModule(readFileSync("app/api/donations/[id]/retry/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const dependencies: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: Record<string, unknown>, init?: { status?: number }) => ({ status: init?.status ?? 200, body }) } },
    "next-auth": { getServerSession: async () => null },
    "@/app/api/auth/[...nextauth]/options": { authOptions: {} },
    "@/lib/prisma": {
      prisma: {
        donation: {
          findUnique: async () => source,
          count: async () => { trace.push("count"); return chainCount; },
          create: async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return { ...data, id: "c".repeat(24) }; },
        },
      },
    },
    "@/lib/audit-log": { writeAuditLog: async () => {}, auditActorFromSiteSession: () => ({}), auditStreamForRole: () => "SITE" },
    "@/lib/donations/access-token": { mintDonationAccessToken: () => "minted-token", donationTokenMatches: () => true },
    /* The `@@index([retryRootId])` in schema.prisma never reaches MongoDB — the
       production build runs `prisma generate`, never `db push` — so the index the
       count depends on is created at runtime instead. */
    "@/lib/donations/retry-chain-index": { ensureDonationRetryChainIndex: async () => { trace.push("index"); return true; } },
  };
  new vm.Script(code).runInNewContext({
    module: loaded, exports: loaded.exports, console, URL, process: { env: {} },
    require: (name: string) => { if (!(name in dependencies)) throw Error("Unexpected import " + name); return dependencies[name]; },
  });
  return loaded.exports;
}

const request = { json: async () => ({ t: "token" }), url: `https://example.org/api/donations/${ID}/retry` };
const sourceRow = (retryDepth: number | null, retryRootId: string | null = null) => ({
  id: ID, donorId: DONOR, accessToken: "token", paidAt: null, subscriptionId: null,
  retryDepth, retryRootId, items: [], categoryItems: [], amount: 100, currency: "USD",
  teamSupport: 0, coverFees: false, fees: 0, totalAmount: 100, paymentMethod: "CARD",
  status: "FAILED",
});

test("a first retry of an original order is allowed, and roots the chain at it", async () => {
  const created: Record<string, unknown>[] = [];
  const route = load(sourceRow(null), created, 0);
  const result = await route.POST(request, { params: Promise.resolve({ id: ID }) });
  assert.equal(result.status, 200);
  assert.equal(created.length, 1);
  assert.equal(created[0].retryDepth, 1);
  assert.equal(created[0].retryOfDonationId, ID);
  assert.equal(created[0].retryRootId, ID, "the original order is the chain's root");
});

test("a deeper retry carries the same root forward and counts up", async () => {
  const ROOT = "f".repeat(24);
  const created: Record<string, unknown>[] = [];
  const route = load(sourceRow(1, ROOT), created, 1);
  const result = await route.POST(request, { params: Promise.resolve({ id: ID }) });
  assert.equal(result.status, 200);
  assert.equal(created[0].retryRootId, ROOT, "the root is inherited, not reset to the parent");
  assert.equal(created[0].retryDepth, 2);
});

test("the ceiling counts the whole chain, so retrying the same source again is refused too", async () => {
  // The hole a depth-only cap left (PR #432 review): asking the original order
  // for clone after clone, each one depth 1, is unlimited card attempts.
  for (const existing of [3, 4, 99]) {
    const created: Record<string, unknown>[] = [];
    const route = load(sourceRow(null), created, existing);
    const result = await route.POST(request, { params: Promise.resolve({ id: ID }) });
    assert.equal(result.status, 429, `a chain already holding ${existing} should be refused`);
    assert.equal(result.body.code, "RETRY_LIMIT_REACHED");
    assert.equal(created.length, 0, "a refused retry must not create a donation row");
  }
});

test("a chain under the ceiling still goes through", async () => {
  for (const existing of [0, 1, 2]) {
    const created: Record<string, unknown>[] = [];
    const route = load(sourceRow(null), created, existing);
    const result = await route.POST(request, { params: Promise.resolve({ id: ID }) });
    assert.equal(result.status, 200, `a chain holding ${existing} should still be allowed`);
    assert.equal(created.length, 1);
  }
});

test("the chain index is ensured before the count that depends on it", async () => {
  // Without the index that count scans the whole Donation collection, which on a
  // site holding tens of thousands of failed card-testing rows is slow enough to
  // be worth leaning on. Order matters, so it is asserted rather than assumed.
  const trace: string[] = [];
  const route = load(sourceRow(null), [], 0, trace);
  await route.POST(request, { params: Promise.resolve({ id: ID }) });
  assert.deepEqual(trace, ["index", "count"]);
});
