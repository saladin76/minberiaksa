import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

/**
 * The scheduled Meta sync reported success every three hours for days and never
 * synced once.
 *
 * `PlatformSyncRun.triggeredBy` is `String? @db.ObjectId` — the admin who asked
 * for the run. The cron routes had no admin, so they put their own name there:
 *
 *   triggeredBy: "cron:marketing-platform-sync"
 *
 * Mongo refused the insert ("Malformed ObjectID: invalid character 'r' was
 * found at index 1"), the route caught it per platform, and answered 200. The
 * cron log, which judges a run by its status code, recorded "HTTP 200" every
 * three hours. The run rows that would have shown the failure were the rows
 * that failed to be created.
 */

function load<T>(file: string, deps: Record<string, unknown>): T {
  const mod = { exports: {} as T };
  const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    module: mod, exports: mod.exports, Date, Map, Set, JSON, Math, Object, Array, Promise, RegExp, Number, String,
    console, process: { env: { DATABASE_URL: "fixture" } },
    require: (id: string) => {
      if (!(id in deps)) throw new Error(`Unexpected import ${id}`);
      return deps[id];
    },
  });
  return mod.exports;
}

const CONNECTION = {
  id: "6aa2eb73817054fc3dd6b2e9",
  platform: "META",
  name: "Arabic Ad Account",
  accountId: "act_1356507251792401",
  accessToken: "token",
  appSecret: null,
  enabled: true,
};

/** Stands in for the collection, and refuses a triggeredBy Mongo would refuse. */
function prismaStub(created: Record<string, unknown>[], updated: Record<string, unknown>[] = []) {
  return {
    marketingPlatformConnection: { findMany: async () => [CONNECTION], update: async () => ({}) },
    platformSyncRun: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const actor = data.triggeredBy;
        if (actor !== undefined && actor !== null && !/^[0-9a-f]{24}$/i.test(String(actor))) {
          throw new Error(`Inconsistent column data: Malformed ObjectID: invalid character '${String(actor)[1]}' was found at index 1 in the provided hex string: "${String(actor)}" for the field 'triggeredBy'`);
        }
        created.push(data);
        return { id: "6b28bd466b8d5c93ec9ef0c2" };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => { updated.push(data); return {}; },
    },
    campaignSnapshot: { deleteMany: async () => ({}), createMany: async () => ({}) },
    adGroupSnapshot: { deleteMany: async () => ({}), createMany: async () => ({}) },
    adSnapshot: { deleteMany: async () => ({}), createMany: async () => ({}) },
  };
}

function loadSync(created: Record<string, unknown>[], audits: Record<string, unknown>[] = [], updated: Record<string, unknown>[] = []) {
  const prisma = prismaStub(created, updated);
  return load<{ runSyncJob: (input: Record<string, unknown>) => Promise<{ ok: boolean; status: string; results: unknown[] }> }>(
    "lib/marketing/sync/index.ts",
    {
      "@/lib/prisma": { prisma },
      "@prisma/client": { Prisma: {} },
      "./meta": { syncMeta: async () => ({ status: "SUCCESS", rowsFetched: 3, message: "ok", snapshots: { campaigns: [], adGroups: [], ads: [] } }) },
      "./google-ads": { syncGoogleAds: async () => ({ status: "NOT_IMPLEMENTED", rowsFetched: 0, message: "" }) },
      "./tiktok": { syncTikTok: async () => ({ status: "NOT_IMPLEMENTED", rowsFetched: 0, message: "" }) },
      "./x": { syncX: async () => ({ status: "NOT_IMPLEMENTED", rowsFetched: 0, message: "" }) },
      "./ga4": { syncGa4: async () => ({ status: "NOT_IMPLEMENTED", rowsFetched: 0, message: "" }) },
      "@/lib/audit-log": {
        writeAuditLog: async (entry: Record<string, unknown>) => {
          /* AuditLog.actorId is `String? @db.ObjectId` too. writeAuditLog
             swallows its own errors, so a bad actorId loses the record in
             silence rather than failing the sync. */
          const actor = entry.actorId;
          if (actor !== undefined && actor !== null && !/^[0-9a-f]{24}$/i.test(String(actor))) return;
          audits.push(entry);
        },
      },
      "@/lib/marketing/secrets": { redactSecretsFromMetadata: (value: unknown) => value },
      "./types": { notImplementedResult: (platform: string) => ({ status: "NOT_IMPLEMENTED", rowsFetched: 0, message: `${platform} not implemented` }) },
    },
  );
}

test("a scheduled run is recorded instead of being refused by the database", async () => {
  const created: Record<string, unknown>[] = [];
  const sync = loadSync(created);
  const outcome = await sync.runSyncJob({
    platform: "meta",
    dateFrom: new Date("2026-12-16T00:00:00.000Z"),
    dateTo: new Date("2026-12-22T23:59:59.999Z"),
    triggeredBy: "cron:marketing-platform-sync",
  });

  assert.equal(outcome.ok, true, "this threw before the fix, on the first insert, every three hours");
  assert.equal(created.length, 1);
  assert.equal(created[0].triggeredBy, undefined, "a schedule is not a person");
  assert.equal((created[0].metadata as { trigger?: string }).trigger, "cron:marketing-platform-sync",
    "but which schedule it was must still be recorded");
});

test("an admin's own run still records who asked for it", async () => {
  const created: Record<string, unknown>[] = [];
  const sync = loadSync(created);
  await sync.runSyncJob({
    platform: "meta",
    dateFrom: new Date("2026-12-16T00:00:00.000Z"),
    dateTo: new Date("2026-12-22T23:59:59.999Z"),
    triggeredBy: "6aa22f4d546cb4fef19bd3e8",
  });

  assert.equal(created[0].triggeredBy, "6aa22f4d546cb4fef19bd3e8");
  assert.equal((created[0].metadata as { trigger?: string }).trigger, undefined, "an id is not a label");
});

test("no caller can put a label where the id goes, whatever it sends", async () => {
  /* The split lives in the writer, not in the two cron routes, so the next
     caller to invent a label cannot bring the outage back. */
  for (const label of ["cron:marketing-meta-sync", "system", "", "   "]) {
    const created: Record<string, unknown>[] = [];
    const sync = loadSync(created);
    const outcome = await sync.runSyncJob({
      platform: "meta",
      dateFrom: new Date("2026-12-16T00:00:00.000Z"),
      dateTo: new Date("2026-12-22T23:59:59.999Z"),
      triggeredBy: label,
    });
    assert.equal(outcome.ok, true, `${JSON.stringify(label)} must not break the insert`);
    assert.equal(created[0].triggeredBy, undefined);
  }
});

/* ── and the schedule must be able to say that it failed ──────────────────── */

function loadCronRoute(outcomeByPlatform: Record<string, { ok: boolean; status: string }>) {
  return load<{ GET: (request: unknown) => Promise<{ status: number; body: { ok: boolean } }> }>(
    "app/api/cron/marketing-platform-sync/route.ts",
    {
      "next/server": { NextResponse: { json: (body: unknown, opts?: { status?: number }) => ({ body, status: opts?.status ?? 200 }) } },
      "@/lib/marketing/sync": {
        runSyncJob: async ({ platform }: { platform: string }) => {
          const outcome = outcomeByPlatform[platform] ?? { ok: false, status: "not_implemented" };
          if (outcome.status === "throws") throw new Error("Malformed ObjectID");
          return { ...outcome, results: [] };
        },
      },
      "@/lib/communication/cron-auth": { isCronAuthorizationValid: () => true },
    },
  );
}

const REQUEST = { headers: { get: () => "Bearer fixture" } };

test("a platform that threw is answered with 500, so the cron log shows it", async () => {
  /* scripts/vps-cron-run.sh logs the response body only on a non-2xx and exits
     non-zero. With 200 it wrote "HTTP 200" for days over a total failure. */
  const route = loadCronRoute({ meta: { ok: false, status: "throws" } });
  const response = await route.GET(REQUEST);
  assert.equal(response.status, 500);
  assert.equal(response.body.ok, false);
});

test("platforms nobody has configured are not a failure", async () => {
  /* Only Meta is connected. google_ads, ga4, tiktok and x answer
     not_implemented on every run and must not page anyone. */
  const route = loadCronRoute({ meta: { ok: true, status: "success" } });
  const response = await route.GET(REQUEST);
  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
});

test("a run with nothing connected at all is quiet, not red", async () => {
  const route = loadCronRoute({});
  const response = await route.GET(REQUEST);
  assert.equal(response.status, 200, "nothing to do is not an error");
  assert.equal(response.body.ok, false);
});

test("a scheduled run leaves an audit trail instead of losing it silently", () => {
  /* `AuditLog.actorId` is `String? @db.ObjectId` as well, and both audit
     writes passed the same label. writeAuditLog catches its own errors, so the
     sync would have finished while every scheduled run's start and end records
     vanished with only a console line. Reported by vercel[bot] on #441. */
  const created: Record<string, unknown>[] = [];
  const audits: Record<string, unknown>[] = [];
  const sync = loadSync(created, audits);
  return sync.runSyncJob({
    platform: "meta",
    dateFrom: new Date("2026-12-16T00:00:00.000Z"),
    dateTo: new Date("2026-12-22T23:59:59.999Z"),
    triggeredBy: "cron:marketing-platform-sync",
  }).then(() => {
    assert.equal(audits.length, 2, "the start and the end are both recorded");
    for (const entry of audits) {
      assert.equal(entry.actorId, undefined, "a schedule is not a person here either");
      assert.equal((entry.metadata as { trigger?: string }).trigger, "cron:marketing-platform-sync");
    }
  });
});

test("an admin's audit trail still names the admin", () => {
  const created: Record<string, unknown>[] = [];
  const audits: Record<string, unknown>[] = [];
  const sync = loadSync(created, audits);
  return sync.runSyncJob({
    platform: "meta",
    dateFrom: new Date("2026-12-16T00:00:00.000Z"),
    dateTo: new Date("2026-12-22T23:59:59.999Z"),
    triggeredBy: "6aa22f4d546cb4fef19bd3e8",
  }).then(() => {
    assert.equal(audits.length, 2);
    for (const entry of audits) assert.equal(entry.actorId, "6aa22f4d546cb4fef19bd3e8");
  });
});

test("a finished run still remembers which schedule ran it", () => {
  /* The end-of-run update rebuilds metadata rather than merging it, so the
     trigger had to be carried over or the finished row forgot the one thing
     this change exists to record. Reported by vercel[bot] on #441. */
  const created: Record<string, unknown>[] = [];
  const updated: Record<string, unknown>[] = [];
  const sync = loadSync(created, [], updated);
  return sync.runSyncJob({
    platform: "meta",
    dateFrom: new Date("2026-12-16T00:00:00.000Z"),
    dateTo: new Date("2026-12-22T23:59:59.999Z"),
    triggeredBy: "cron:marketing-platform-sync",
  }).then(() => {
    const final = updated.at(-1);
    assert.ok(final, "the run is closed out");
    assert.equal((final.metadata as { trigger?: string }).trigger, "cron:marketing-platform-sync");
    assert.equal(final.status, "SUCCESS", "and the rest of the row is unchanged");
  });
});
