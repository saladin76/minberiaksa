/**
 * Read-only: do paid donations and the server-side conversion ledger (Meta / GA4) agree with each other?
 *
 *   cd ~/minberiaksa-release-final
 *   node --import tsx scripts/audit-tracking-donations-readonly.ts            # last 14 days
 *   node --import tsx scripts/audit-tracking-donations-readonly.ts --days 30
 *
 * Checks (counts only, no donor/email/phone/IP/donation id is printed):
 *  1. every PAID donation has a Meta Donate + Purchase row in ConversionEvent, and its state (SENT/FAILED/SKIPPED/missing)
 *  2. the stored event ids are the canonical ones (donate_<id> / purchase_<id>), so browser/server dedup works
 *  3. the event value + currency equal what the donation was actually paid (a mismatch = mixed-up amounts)
 *  4. events marked SENT for a donation that is NOT paid (would be counting money that never arrived)
 *  5. the same event stored twice for one donation
 *  6. country data available to the per-country pixels (profile country vs checkout snapshot, client IP present)
 *  7. GA4 purchase state next to Meta
 *
 * Limit: sends to the *extra* (per-country) pixels are fire-and-forget and are NOT stored in the database, only the
 * primary pixel's result is. Their failures only show up in `pm2 logs` ("[Meta CAPI] extra pixel send failed").
 *
 * No database writes, no provider calls.
 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { metaDonationEventId, metaPurchaseEventId } from "../lib/tracking/canonical";

loadEnvConfig(process.cwd(), false);

const args = process.argv.slice(2);
const daysIndex = args.indexOf("--days");
const days = daysIndex >= 0 ? Number(args[daysIndex + 1]) : 14;
if (!Number.isFinite(days) || days < 1 || days > 365) throw new Error("--days must be between 1 and 365");

const prisma = new PrismaClient({ log: [] });
const since = new Date(Date.now() - days * 86_400_000);
const settleBefore = new Date(Date.now() - 15 * 60_000); // give the webhook a few minutes

type Doc = Record<string, unknown>;
const docs = (reply: unknown): Doc[] => {
  const batch = ((reply as { cursor?: { firstBatch?: unknown } } | null)?.cursor?.firstBatch) as unknown;
  return Array.isArray(batch) ? (batch as Doc[]) : [];
};
const find = async (filter: Doc, projection: Doc): Promise<Doc[]> =>
  docs(await prisma.$runCommandRaw({ find: "ConversionEvent", filter, projection, batchSize: 10000, limit: 10000 } as never));

const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
const top = (map: Map<string, number>, limit = 10) => [...map].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([name, count]) => ({ name, count }));
const cc = (v: unknown) => (typeof v === "string" && /^[A-Za-z]{2}$/.test(v.trim()) && v.trim().toUpperCase() !== "XX" ? v.trim().toUpperCase() : null);
const str = (o: Record<string, unknown> | null, k: string) => (o && typeof o[k] === "string" ? (o[k] as string).trim() : "");
const cleanError = (e: unknown) => String(e ?? "").replace(/[0-9a-f]{24}/gi, "<id>").replace(/\d{6,}/g, "<n>").slice(0, 90) || "(no message)";
const expectedValue = (r: { totalAmount: number | null; amount: number | null; teamSupport: number | null; fees: number | null }) => {
  const total = Number(r.totalAmount ?? 0);
  if (Number.isFinite(total) && total > 0) return total;
  return Number(r.amount ?? 0) + Number(r.teamSupport ?? 0) + Number(r.fees ?? 0);
};

async function main() {
  const rows = await prisma.donation.findMany({
    where: { status: "PAID", paidAt: { gte: since, lte: settleBefore } },
    select: { id: true, amount: true, teamSupport: true, fees: true, totalAmount: true, currency: true, donorCountryCode: true, attribution: true, conversionEventsSentAt: true, provider: true },
  });

  const ids = rows.map(r => r.id);
  const byDonation = new Map<string, Doc[]>();
  for (let i = 0; i < ids.length; i += 300) {
    const chunk = ids.slice(i, i + 300);
    for (const d of await find({ donationId: { $in: chunk } }, { donationId: 1, eventId: 1, eventName: 1, platform: 1, channel: 1, status: 1, value: 1, currency: 1, error: 1 })) {
      const id = String(d.donationId);
      (byDonation.get(id) ?? byDonation.set(id, []).get(id)!).push(d);
    }
  }

  const state = { bothSent: 0, donateOnly: 0, purchaseOnly: 0, neitherSent: 0, noLedgerRowsAtAll: 0, legacyMarkerOnly: 0 };
  const states = { donate: new Map<string, number>(), purchase: new Map<string, number>(), ga4: new Map<string, number>() };
  const failedReasons = new Map<string, number>();
  const wrongEventId = { donate: 0, purchase: 0 };
  const valueMismatch = { count: 0, currency: 0 };
  const duplicates = { count: 0 };
  const country = { profileOnly: 0, snapshotOnly: 0, both: 0, none: 0, disagree: 0, withClientIp: 0 };
  const paidCountries = new Map<string, number>();
  const byProvider = new Map<string, number>();

  for (const row of rows) {
    const events = byDonation.get(row.id) ?? [];
    const meta = events.filter(e => e.platform === "META" && e.channel === "server");
    const pick = (name: string) => meta.filter(e => e.eventName === name);
    const donate = pick("Donate"), purchase = pick("Purchase");
    const dState = donate.find(e => e.status === "SENT")?.status ?? donate[0]?.status ?? "MISSING";
    const pState = purchase.find(e => e.status === "SENT")?.status ?? purchase[0]?.status ?? "MISSING";
    bump(states.donate, String(dState));
    bump(states.purchase, String(pState));
    const ga4 = events.filter(e => e.platform === "GA4" && e.channel === "server");
    bump(states.ga4, String(ga4.find(e => e.status === "SENT")?.status ?? ga4[0]?.status ?? "MISSING"));

    if (events.length === 0) {
      state.noLedgerRowsAtAll += 1;
      if (row.conversionEventsSentAt) state.legacyMarkerOnly += 1;
    }
    if (dState === "SENT" && pState === "SENT") state.bothSent += 1;
    else if (dState === "SENT") state.donateOnly += 1;
    else if (pState === "SENT") state.purchaseOnly += 1;
    else state.neitherSent += 1;

    for (const e of [...donate, ...purchase]) {
      if (e.status === "FAILED") bump(failedReasons, `${e.eventName}: ${cleanError(e.error)}`);
    }
    if (donate.some(e => e.eventId !== metaDonationEventId(row.id, "success"))) wrongEventId.donate += 1;
    if (purchase.some(e => e.eventId !== metaPurchaseEventId(row.id))) wrongEventId.purchase += 1;
    if (donate.length > 1 || purchase.length > 1) duplicates.count += 1;

    const want = expectedValue(row);
    const cur = (row.currency || "USD").toUpperCase();
    for (const e of [...donate, ...purchase].filter(x => x.status === "SENT")) {
      const v = Number(e.value);
      if (!(want > 0) || !Number.isFinite(v) || Math.abs(v - want) / want > 0.01) valueMismatch.count += 1;
      else if (typeof e.currency === "string" && e.currency.toUpperCase() !== cur) valueMismatch.currency += 1;
    }

    const attribution = row.attribution && typeof row.attribution === "object" && !Array.isArray(row.attribution) ? (row.attribution as Record<string, unknown>) : null;
    const profile = cc(row.donorCountryCode);
    const snapshot = cc(str(attribution, "country_code") || str(attribution, "country"));
    if (profile && snapshot) { country.both += 1; if (profile !== snapshot) country.disagree += 1; }
    else if (profile) country.profileOnly += 1;
    else if (snapshot) country.snapshotOnly += 1;
    else country.none += 1;
    if (str(attribution, "client_ip") || str(attribution, "client_ip_address")) country.withClientIp += 1;
    bump(paidCountries, profile ?? snapshot ?? "unknown");
    bump(byProvider, String(row.provider ?? "unknown"));
  }

  // Events recorded as SENT for donations that are not paid.
  const sentEvents = await find({ platform: "META", channel: "server", status: "SENT", eventName: { $in: ["Donate", "Purchase"] }, createdAt: { $gte: since } }, { donationId: 1, eventName: 1 });
  const sentIds = [...new Set(sentEvents.map(e => String(e.donationId ?? "")).filter(Boolean))];
  let sentForUnpaid = 0, sentForMissingDonation = 0;
  const unpaidStatuses = new Map<string, number>();
  for (let i = 0; i < sentIds.length; i += 500) {
    const chunk = sentIds.slice(i, i + 500);
    const found = await prisma.donation.findMany({ where: { id: { in: chunk } }, select: { id: true, status: true } });
    const known = new Map(found.map(f => [f.id, f.status]));
    for (const id of chunk) {
      const status = known.get(id);
      if (!status) sentForMissingDonation += 1;
      else if (status !== "PAID") { sentForUnpaid += 1; bump(unpaidStatuses, String(status)); }
    }
  }

  const total = rows.length || 1;
  const pct = (n: number) => `${((n / total) * 100).toFixed(1)}%`;
  console.log(JSON.stringify({
    window: { days, since: since.toISOString(), note: "donations paid in the last 15 minutes are excluded (webhook still settling)" },
    paidDonations: rows.length,
    byProvider: top(byProvider),
    metaServerLedger: {
      donateAndPurchaseBothSent: { count: state.bothSent, share: pct(state.bothSent) },
      donateOnly: state.donateOnly,
      purchaseOnly: state.purchaseOnly,
      neitherSent: { count: state.neitherSent, share: pct(state.neitherSent) },
      noLedgerRowsAtAll: state.noLedgerRowsAtAll,
      ofWhichOldDonateMarkerOnly: state.legacyMarkerOnly,
      donateStates: top(states.donate),
      purchaseStates: top(states.purchase),
      failedReasons: top(failedReasons, 12),
    },
    ga4ServerPurchaseStates: top(states.ga4),
    integrity: {
      donationsWithNonCanonicalEventId: wrongEventId,
      sentValueDiffersFromPaidAmountOver1Percent: valueMismatch.count,
      sentCurrencyDiffersFromDonation: valueMismatch.currency,
      donationsWithDuplicateRows: duplicates.count,
      sentForDonationsThatAreNotPaid: { count: sentForUnpaid, statuses: top(unpaidStatuses) },
      sentForUnknownDonation: sentForMissingDonation,
    },
    countryDataForPerCountryPixels: {
      ...country,
      note: "disagree = profile country differs from the checkout snapshot. The server fan-out uses the IP country first (needs a client IP), then the profile country.",
      paidByCountry: top(paidCountries, 15),
    },
    notStoredInDatabase: "Sends to the extra per-country pixels are not logged here. Check: pm2 logs minberiaksa --lines 2000 --nostream | grep -c 'extra pixel send failed'",
  }, null, 2));
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
