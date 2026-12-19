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

function load(source: Record<string, unknown>, created: Record<string, unknown>[]): Route {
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
          create: async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return { ...data, id: "c".repeat(24) }; },
        },
      },
    },
    "@/lib/audit-log": { writeAuditLog: async () => {}, auditActorFromSiteSession: () => ({}), auditStreamForRole: () => "SITE" },
    "@/lib/donations/access-token": { mintDonationAccessToken: () => "minted-token", donationTokenMatches: () => true },
  };
  new vm.Script(code).runInNewContext({
    module: loaded, exports: loaded.exports, console, URL, process: { env: {} },
    require: (name: string) => { if (!(name in dependencies)) throw Error("Unexpected import " + name); return dependencies[name]; },
  });
  return loaded.exports;
}

const request = { json: async () => ({ t: "token" }), url: `https://example.org/api/donations/${ID}/retry` };
const sourceRow = (retryDepth: number | null) => ({
  id: ID, donorId: DONOR, accessToken: "token", paidAt: null, subscriptionId: null,
  retryDepth, items: [], categoryItems: [], amount: 100, currency: "USD", teamSupport: 0,
  coverFees: false, fees: 0, totalAmount: 100, paymentMethod: "CARD", status: "FAILED",
});

test("a first retry of an original order is allowed and records depth 1", async () => {
  const created: Record<string, unknown>[] = [];
  const route = load(sourceRow(null), created);
  const result = await route.POST(request, { params: Promise.resolve({ id: ID }) });
  assert.equal(result.status, 200);
  assert.equal(created.length, 1);
  assert.equal(created[0].retryDepth, 1);
  assert.equal(created[0].retryOfDonationId, ID);
});

test("the chain keeps going up to the ceiling, counting each clone", async () => {
  for (const [depth, expected] of [[1, 2], [2, 3]] as const) {
    const created: Record<string, unknown>[] = [];
    const route = load(sourceRow(depth), created);
    const result = await route.POST(request, { params: Promise.resolve({ id: ID }) });
    assert.equal(result.status, 200, `depth ${depth} should still be allowed`);
    assert.equal(created[0].retryDepth, expected);
  }
});

test("past the ceiling the chain is refused and nothing is created", async () => {
  for (const depth of [3, 4, 99]) {
    const created: Record<string, unknown>[] = [];
    const route = load(sourceRow(depth), created);
    const result = await route.POST(request, { params: Promise.resolve({ id: ID }) });
    assert.equal(result.status, 429, `depth ${depth} should be refused`);
    assert.equal(result.body.code, "RETRY_LIMIT_REACHED");
    assert.equal(created.length, 0, "a refused retry must not create a donation row");
  }
});
