import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncMeta } from "../../lib/marketing/sync/meta";
import type { SyncClientResult } from "../../lib/marketing/sync/types";

/**
 * The owner's question was which ad a donation came from, and whether the site
 * and the ad account agree on it. They could not: until 2026-12-21 the adset
 * and ad reports were fetched without `actions`, and the mappers wrote a
 * hardcoded 0 for both conversion fields. Spend, impressions and clicks joined
 * per ad perfectly well, so the table looked alive while "platform
 * conversions" was 0 on every ad the account had ever run. Only the campaign
 * level asked for actions, which is why the platform totals matched (Meta 189
 * vs site 180 for the week) and hid it.
 */

interface Call { level: string; fields: string[]; actionReportTime: string | null; at: number; settled: number }

/** Stands in for Meta Insights: records what was asked, answers one page per level. */
function metaStub(rowsByLevel: Record<string, Array<Record<string, unknown>>>, delayMs = 0) {
  const calls: Call[] = [];
  const fetchStub = async (input: string | URL): Promise<Response> => {
    const url = new URL(String(input));
    const level = url.searchParams.get("level") ?? "";
    const call: Call = {
      level,
      fields: (url.searchParams.get("fields") ?? "").split(","),
      actionReportTime: url.searchParams.get("action_report_time"),
      at: Date.now(),
      settled: 0,
    };
    calls.push(call);
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    call.settled = Date.now();
    return new Response(JSON.stringify({ data: rowsByLevel[level] ?? [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { calls, fetchStub };
}

const PURCHASE = [{ action_type: "offsite_conversion.fb_pixel_purchase", value: "3" }];
const PURCHASE_VALUE = [{ action_type: "offsite_conversion.fb_pixel_purchase", value: "275.5" }];

function row(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    date_start: "2026-12-15",
    date_stop: "2026-12-15",
    account_currency: "USD",
    campaign_id: "c1",
    campaign_name: "Winter",
    spend: "120",
    impressions: "5000",
    clicks: "200",
    actions: PURCHASE,
    action_values: PURCHASE_VALUE,
    ...extra,
  };
}

const CONNECTION = { accountId: "act_1356507251792401", accessToken: "EAAtest-token", appSecret: null, defaultCurrency: "USD" };

async function run(stub: ReturnType<typeof metaStub>): Promise<SyncClientResult> {
  const original = globalThis.fetch;
  globalThis.fetch = stub.fetchStub as unknown as typeof globalThis.fetch;
  try {
    return await syncMeta({
      connection: CONNECTION,
      dateFrom: new Date("2026-12-15T00:00:00.000Z"),
      dateTo: new Date("2026-12-21T23:59:59.999Z"),
    } as Parameters<typeof syncMeta>[0]);
  } finally {
    globalThis.fetch = original;
  }
}

/* ── what is asked of Meta ────────────────────────────────────────────────── */

test("every level asks Meta for conversions, not just the campaign", async () => {
  const stub = metaStub({ campaign: [], adset: [], ad: [] });
  await run(stub);

  assert.deepEqual(stub.calls.map((call) => call.level).sort(), ["ad", "adset", "campaign"]);
  for (const call of stub.calls) {
    assert.ok(call.fields.includes("actions"), `${call.level} must request actions`);
    assert.ok(call.fields.includes("action_values"), `${call.level} must request action_values`);
  }
});

test("all three levels count on the same attribution basis", () => {
  /* A campaign's number and the sum of its ads are only comparable if both are
     reported against the same clock. */
  const stub = metaStub({ campaign: [], adset: [], ad: [] });
  return run(stub).then(() => {
    for (const call of stub.calls) assert.equal(call.actionReportTime, "conversion", call.level);
  });
});

test("no argument can switch conversions back off", () => {
  /* The old bug was one boolean passed as false at two call sites. The field
     list is a constant now, so there is nothing left to pass. */
  const source = fs.readFileSync("lib/marketing/sync/meta.ts", "utf8");
  assert.doesNotMatch(source, /includeActions/, "the opt-out parameter must stay gone");
  assert.doesNotMatch(source, /reportedConversions: 0/, "no mapper may hardcode zero conversions");
  assert.doesNotMatch(source, /reportedConversionValue: 0/, "nor zero value");
  assert.match(source, /const FIELDS = \[/, "the field list is fixed, not built per call");
});

/* ── what comes back ──────────────────────────────────────────────────────── */

test("an ad's conversions and value survive into its snapshot", async () => {
  const stub = metaStub({
    campaign: [row({})],
    adset: [row({ adset_id: "s1", adset_name: "Broad" })],
    ad: [row({ adset_id: "s1", adset_name: "Broad", ad_id: "120251553841690107", ad_name: "Winter video" })],
  });
  const result = await run(stub);

  assert.equal(result.status, "SUCCESS");
  const ad = result.snapshots?.ads?.[0];
  assert.ok(ad, "an ad snapshot is expected");
  assert.equal(ad.adId, "120251553841690107");
  assert.equal(ad.reportedConversions, 3, "this is what used to be 0 on every ad");
  assert.equal(ad.reportedConversionValue, 275.5);
});

test("an adset's conversions and value survive into its snapshot", async () => {
  const stub = metaStub({
    campaign: [row({})],
    adset: [row({ adset_id: "s1", adset_name: "Broad" })],
    ad: [],
  });
  const result = await run(stub);

  const adGroup = result.snapshots?.adGroups?.[0];
  assert.ok(adGroup, "an adset snapshot is expected");
  assert.equal(adGroup.reportedConversions, 3);
  assert.equal(adGroup.reportedConversionValue, 275.5);
});

test("a row Meta reports with no donation action still reads zero", async () => {
  /* Zero must mean "Meta reported none", which is exactly what it could not
     mean before. An ad that spent without converting is a real and useful row. */
  const stub = metaStub({
    campaign: [],
    adset: [],
    ad: [row({ ad_id: "a1", ad_name: "No conversions", actions: [{ action_type: "link_click", value: "40" }], action_values: [] })],
  });
  const result = await run(stub);

  const ad = result.snapshots?.ads?.[0];
  assert.ok(ad);
  assert.equal(ad.reportedConversions, 0);
  assert.equal(ad.reportedConversionValue, 0);
  assert.equal(ad.clicks, 200, "the rest of the row is unaffected");
});

test("one donation listed under several action types is still one donation", async () => {
  /* Meta repeats a conversion under overlapping types. Now that ads carry
     conversions too, double counting would land on every ad row rather than
     only the campaign. */
  const stub = metaStub({
    campaign: [],
    adset: [],
    ad: [row({
      ad_id: "a1",
      actions: [
        { action_type: "offsite_conversion.fb_pixel_purchase", value: "2" },
        { action_type: "purchase", value: "2" },
        { action_type: "omni_purchase", value: "2" },
        { action_type: "donate_total", value: "2" },
      ],
      action_values: [
        { action_type: "offsite_conversion.fb_pixel_purchase", value: "100" },
        { action_type: "purchase", value: "100" },
      ],
    })],
  });
  const result = await run(stub);

  assert.equal(result.snapshots?.ads?.[0]?.reportedConversions, 2, "2, never 8");
  assert.equal(result.snapshots?.ads?.[0]?.reportedConversionValue, 100, "100, never 200");
});

/* ── what it costs ────────────────────────────────────────────────────────── */

test("the three reports are fetched together, not one after another", async () => {
  /* Asking for actions at all three levels adds weight to two of them. The
     levels are independent reports over one window, so they overlap instead of
     queueing: in sequence an account's sync costs the sum of all three, and
     the largest account here already took 8m46s before this change. */
  const stub = metaStub({ campaign: [], adset: [], ad: [] }, 120);
  const startedAt = Date.now();
  await run(stub);
  const elapsed = Date.now() - startedAt;

  assert.equal(stub.calls.length, 3);
  assert.ok(elapsed < 300, `three 120ms reports overlapped should take ~120ms, took ${elapsed}ms`);
  const lastStart = Math.max(...stub.calls.map((call) => call.at));
  const firstEnd = Math.min(...stub.calls.map((call) => call.settled));
  assert.ok(lastStart < firstEnd, "the last request starts before the first one finishes");
});

test("a failing level stops its siblings instead of leaving them paging", async () => {
  /* Promise.all rejects on the first failure and cancels nothing. Without the
     abort, the two survivors kept paging into the next account's sync: quota
     spent on rows nobody reads, and more than three Meta requests in flight at
     once, which is the ceiling the one-account-at-a-time loop assumes.
     Reported by vercel[bot] on #439. */
  let pagesServed = 0;
  let stillPaging = false;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const level = new URL(String(input)).searchParams.get("level");
    if (level === "ad") throw new Error("Meta is having a moment");
    // The other two are long reports: many pages, each slow.
    pagesServed += 1;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 40);
      init?.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("aborted")); });
    });
    return new Response(JSON.stringify({ data: [], paging: { next: `https://graph.facebook.com/v21.0/act_1/insights?level=${level}&page=${pagesServed}` } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof globalThis.fetch;

  try {
    const result = await syncMeta({
      connection: CONNECTION,
      dateFrom: new Date("2026-12-15T00:00:00.000Z"),
      dateTo: new Date("2026-12-21T23:59:59.999Z"),
    } as Parameters<typeof syncMeta>[0]);
    assert.equal(result.status, "FAILED");

    // Whatever they had served by the time the ad level threw, they must stop now.
    const servedWhenSyncReturned = pagesServed;
    await new Promise((resolve) => setTimeout(resolve, 250));
    stillPaging = pagesServed > servedWhenSyncReturned;
    assert.equal(stillPaging, false, `siblings kept paging after the sync returned (${servedWhenSyncReturned} → ${pagesServed})`);
  } finally {
    globalThis.fetch = original;
  }
});

test("a successful sync does not reject anything on the way out", async () => {
  /* The abort runs in a finally, so it fires after success too. By then all
     three have settled and it must change nothing. */
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    const stub = metaStub({ campaign: [row({})], adset: [row({ adset_id: "s1" })], ad: [row({ ad_id: "a1" })] });
    const result = await run(stub);
    assert.equal(result.status, "SUCCESS");
    assert.equal(result.rowsFetched, 3);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(unhandled, [], "aborting settled requests must not surface a rejection");
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("one failing level fails the sync rather than reporting a partial account", async () => {
  /* Promise.all rejects on the first failure. Half an account's conversions
     silently stored would be worse than a run the owner can see failed. */
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL) => {
    const level = new URL(String(input)).searchParams.get("level");
    if (level === "ad") return new Response(JSON.stringify({ error: { message: "Meta is having a moment" } }), { status: 500 });
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  try {
    const result = await syncMeta({
      connection: CONNECTION,
      dateFrom: new Date("2026-12-15T00:00:00.000Z"),
      dateTo: new Date("2026-12-21T23:59:59.999Z"),
    } as Parameters<typeof syncMeta>[0]);
    assert.equal(result.status, "FAILED");
    assert.equal(result.rowsFetched, 0);
    assert.match(result.error ?? "", /Meta is having a moment/);
  } finally {
    globalThis.fetch = original;
  }
});
