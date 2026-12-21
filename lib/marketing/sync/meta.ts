import { createHmac } from "crypto";
import type { SyncAdGroupSnapshot, SyncAdSnapshot, SyncCampaignSnapshot, SyncClient, SyncClientResult } from "./types";
import { missingConfigResult } from "./types";
import { donationCountFromActions, donationValueFromActions } from "./meta-donation-actions";

const GRAPH_VERSION = "v21.0";
const BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
type MetaInsightRow = Record<string, unknown>;

function asString(value: unknown): string | null { return typeof value === "string" && value.trim() ? value.trim() : null; }
function asNumber(value: unknown): number { if (typeof value === "number" && Number.isFinite(value)) return value; if (typeof value === "string") { const n = Number(value); return Number.isFinite(n) ? n : 0; } return 0; }
function dayStart(date: string): Date { return new Date(`${date}T00:00:00.000Z`); }
function dateKey(date: Date): string { return date.toISOString().slice(0, 10); }
function cleanAccountId(accountId: string): string { const id = accountId.trim(); return id.startsWith("act_") ? id : `act_${id}`; }
function proofForServerCalls(token: string, secret?: string | null): string | null { const clean = secret?.trim(); if (!clean) return null; return createHmac("sha256", clean).update(token).digest("hex"); }

function friendlyMetaError(message: string): { message: string; error: string; missing?: string[] } {
  const lower = message.toLowerCase();
  if (lower.includes("invalid appsecret_proof")) return { message: "فشلت مزامنة Meta لأن App Secret غير مطابق للـ Access Token.", error: "Invalid appsecret_proof: حدّث App Secret الصحيح لنفس Meta App الذي صدر منه Access Token، أو أعد توليد Token من نفس التطبيق.", missing: ["validAppSecret"] };
  if (lower.includes("appsecret_proof") && lower.includes("require")) return { message: "فشلت مزامنة Meta لأن الحساب يتطلب App Secret Proof.", error: "Meta requires appsecret_proof: أضف App Secret الصحيح في اتصال Meta ثم أعد المزامنة.", missing: ["appSecret"] };
  return { message: "فشلت مزامنة Meta Insights API.", error: message.slice(0, 240) };
}

function reportedConversions(row: MetaInsightRow): number { return donationCountFromActions(row.actions); }
function reportedConversionValue(row: MetaInsightRow): number { return donationValueFromActions(row.actions, row.action_values); }

/**
 * Reads every page of one Insights report.
 *
 * `cancel` belongs to the account, not to the page: the three reports are
 * fetched together, and if one of them throws the other two have to stop. They
 * were abandoned rather than stopped at first, so a failure mid-pagination
 * left two loops paging on into the next account's sync, spending quota on
 * rows nobody would read and breaking the three-requests-at-a-time ceiling the
 * caller relies on. Each page still carries its own 60s timeout as well; the
 * two signals are combined so whichever fires first ends the request.
 */
async function graphGetAll(path: string, token: string, proof: string | null, params: Record<string, string>, cancel: AbortSignal): Promise<MetaInsightRow[]> {
  const rows: MetaInsightRow[] = [];
  const url = new URL(`${BASE}/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set("access_token", token);
  if (proof) url.searchParams.set("appsecret_proof", proof);
  let next: string | null = url.toString();
  while (next) {
    cancel.throwIfAborted();
    const pageUrl = new URL(next);
    if (proof && !pageUrl.searchParams.get("appsecret_proof")) pageUrl.searchParams.set("appsecret_proof", proof);
    const res = await fetch(pageUrl.toString(), { cache: "no-store", signal: AbortSignal.any([cancel, AbortSignal.timeout(60_000)]) });
    const data = (await res.json().catch(() => ({}))) as { data?: MetaInsightRow[]; paging?: { next?: string }; error?: { message?: string } };
    if (!res.ok) throw new Error(data.error?.message || `Meta API HTTP ${res.status}`);
    if (Array.isArray(data.data)) rows.push(...data.data);
    next = data.paging?.next ?? null;
  }
  return rows;
}

/* `actions` and `action_values` are not optional here. They were, and the two
   levels that skipped them reported no conversions at all; see toAdGroup. The
   switch is gone so that no single argument can empty those columns again. */
const FIELDS = ["date_start", "date_stop", "account_currency", "campaign_id", "campaign_name", "adset_id", "adset_name", "ad_id", "ad_name", "objective", "impressions", "clicks", "spend", "ctr", "cpc", "cpm", "actions", "action_values"].join(",");

function baseParams(dateFrom: Date, dateTo: Date, level: "campaign" | "adset" | "ad") {
  return { time_increment: "1", time_range: JSON.stringify({ since: dateKey(dateFrom), until: dateKey(dateTo) }), level, limit: "500", fields: FIELDS, action_report_time: "conversion" };
}

function toCampaign(row: MetaInsightRow): SyncCampaignSnapshot | null {
  const campaignId = asString(row.campaign_id); const date = asString(row.date_start); if (!campaignId || !date) return null;
  return { date: dayStart(date), campaignId, campaignName: asString(row.campaign_name), objective: asString(row.objective), spend: asNumber(row.spend), impressions: Math.round(asNumber(row.impressions)), clicks: Math.round(asNumber(row.clicks)), ctr: asNumber(row.ctr) || null, cpc: asNumber(row.cpc) || null, cpm: asNumber(row.cpm) || null, reportedConversions: reportedConversions(row), reportedConversionValue: reportedConversionValue(row), currency: asString(row.account_currency), raw: row };
}

/*
 * Conversions are read at every level, not just the campaign.
 *
 * Until 2026-12-21 the adset and ad rows were fetched without `actions`, and
 * these two functions wrote a hardcoded 0 for both conversion fields. Spend,
 * impressions and clicks joined per ad correctly, so the reconciliation table
 * looked alive — every ad row carried real Meta money — while "platform
 * conversions" and "platform ROAS" read 0 on every ad and every adset the
 * account had ever run. Nothing could ever match below the campaign, which is
 * the one level the owner most needs: which ad a donation actually came from.
 * Platform totals agreed (Meta 189 vs site 180 for the week) only because the
 * campaign call did ask for actions, which is what hid this for so long.
 *
 * baseParams sets `action_report_time: "conversion"` for all three levels, so
 * a campaign's number and the sum of its ads are counted on the same basis
 * rather than on two different ones.
 */
function toAdGroup(row: MetaInsightRow): SyncAdGroupSnapshot | null {
  const adGroupId = asString(row.adset_id); const date = asString(row.date_start); if (!adGroupId || !date) return null;
  return { date: dayStart(date), campaignId: asString(row.campaign_id), campaignName: asString(row.campaign_name), adGroupId, adGroupName: asString(row.adset_name), country: null, placement: null, spend: asNumber(row.spend), impressions: Math.round(asNumber(row.impressions)), clicks: Math.round(asNumber(row.clicks)), reportedConversions: reportedConversions(row), reportedConversionValue: reportedConversionValue(row), currency: asString(row.account_currency), raw: row };
}

function toAd(row: MetaInsightRow): SyncAdSnapshot | null {
  const adId = asString(row.ad_id); const date = asString(row.date_start); if (!adId || !date) return null;
  return { date: dayStart(date), campaignId: asString(row.campaign_id), campaignName: asString(row.campaign_name), adGroupId: asString(row.adset_id), adGroupName: asString(row.adset_name), adId, adName: asString(row.ad_name), country: null, placement: null, spend: asNumber(row.spend), impressions: Math.round(asNumber(row.impressions)), clicks: Math.round(asNumber(row.clicks)), reportedConversions: reportedConversions(row), reportedConversionValue: reportedConversionValue(row), currency: asString(row.account_currency), raw: row };
}

export const syncMeta: SyncClient = async ({ connection, dateFrom, dateTo }): Promise<SyncClientResult> => {
  const missing: string[] = [];
  if (!connection.accountId) missing.push("accountId");
  if (!connection.accessToken) missing.push("accessToken");
  if (missing.length > 0) return missingConfigResult(missing, "ناقص بيانات Meta  أكمل Ad Account ID و Access Token.");
  /* The three levels are independent reports over the same window, so they are
     fetched together rather than one after another. They used to run in
     sequence, which made an account's sync as slow as the sum of all three:
     the largest account here (809 ads) took 8m46s and the HTTP call that
     started it had long since timed out. Asking for actions at all three
     levels adds weight to two of them, and this is what pays for it.

     The accounts themselves still run one at a time, so a sync holds three
     Meta requests at once whatever the account count — but only because the
     `finally` below stops the siblings of a report that throws. Promise.all
     rejects on the first failure without cancelling anything, so without it
     the two survivors would page on into the next account and the ceiling
     would be a claim rather than a fact. Aborting after the fact is safe:
     Promise.all has already attached handlers to all three, so the late
     rejections are caught and discarded rather than going unhandled. */
  const cancelSiblings = new AbortController();
  try {
    const account = cleanAccountId(connection.accountId!);
    const token = connection.accessToken!;
    const proof = proofForServerCalls(token, connection.appSecret);
    const insights = `${account}/insights`;
    const [campaignRows, adsetRows, adRows] = await Promise.all([
      graphGetAll(insights, token, proof, baseParams(dateFrom, dateTo, "campaign"), cancelSiblings.signal),
      graphGetAll(insights, token, proof, baseParams(dateFrom, dateTo, "adset"), cancelSiblings.signal),
      graphGetAll(insights, token, proof, baseParams(dateFrom, dateTo, "ad"), cancelSiblings.signal),
    ]);
    const campaigns = campaignRows.map(toCampaign).filter(Boolean) as SyncCampaignSnapshot[];
    const adGroups = adsetRows.map(toAdGroup).filter(Boolean) as SyncAdGroupSnapshot[];
    const ads = adRows.map(toAd).filter(Boolean) as SyncAdSnapshot[];
    const rowsFetched = campaigns.length + adGroups.length + ads.length;
    return { status: "SUCCESS", rowsFetched, message: `تمت مزامنة Meta Insights: ${campaigns.length} حملة، ${adGroups.length} مجموعة، ${ads.length} إعلان.`, snapshots: { campaigns, adGroups, ads } };
  } catch (error) {
    const raw = error instanceof Error ? error.message : "Meta API sync failed";
    const friendly = friendlyMetaError(raw);
    return { status: friendly.missing?.length ? "MISSING_CONFIG" : "FAILED", rowsFetched: 0, message: friendly.message, error: friendly.error, missingRequiredFields: friendly.missing };
  } finally {
    // After success this is a no-op: all three have already settled.
    cancelSiblings.abort();
  }
};
