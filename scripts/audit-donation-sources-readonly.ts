/**
 * Read-only: where paid donations came from, classified exactly as the dashboard's "مصدر التبرع" column does
 * (lib/attribution/detect-source.ts), so the numbers match what you see there.
 *
 *   cd ~/minberiaksa-release-final
 *   node --import tsx scripts/audit-donation-sources-readonly.ts            # last 30 days
 *   node --import tsx scripts/audit-donation-sources-readonly.ts --days 90
 *
 * It reports counts and campaign names only: no donor, email, phone, IP or donation id is printed.
 * No database writes, no provider calls.
 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { detectDonationSource } from "../lib/attribution/detect-source";

loadEnvConfig(process.cwd(), false);

const args = process.argv.slice(2);
const daysIndex = args.indexOf("--days");
const days = daysIndex >= 0 ? Number(args[daysIndex + 1]) : 30;
if (!Number.isFinite(days) || days < 1 || days > 730) throw new Error("--days must be between 1 and 730");

const prisma = new PrismaClient({ log: [] });
const since = new Date(Date.now() - days * 86_400_000);
const IN_APP = /(FBAN|FBAV|FB_IAB|Instagram|musical_ly|TikTok|BytedanceWebview|WhatsApp|Line\/)/i;
const GENERIC = /^(website|donate|donation|traffic|conversions?|sales|leads?|test|campaign|ad|ads)$/i;

const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
const top = (map: Map<string, number>, limit = 30) => [...map].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([name, count]) => ({ name, count }));

async function main() {
  const channels = new Map<string, number>();
  const metaCampaigns = new Map<string, number>();
  const otherCampaigns = new Map<string, number>();
  let total = 0, metaTotal = 0, metaNoCampaign = 0, metaNumericOnly = 0, metaGeneric = 0, metaNoClickId = 0;
  let unattributed = 0, unattributedInApp = 0, referralOnly = 0;
  let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.donation.findMany({
      where: { status: "PAID", paidAt: { gte: since }, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: "asc" }, take: 1000,
      select: { id: true, attribution: true, conversionEventsSentAt: true, conversionFailedEventsSentAt: true, status: true },
    });
    for (const row of rows) {
      total += 1;
      const attribution = row.attribution && typeof row.attribution === "object" && !Array.isArray(row.attribution) ? (row.attribution as Record<string, unknown>) : null;
      const result = detectDonationSource({ attribution, conversionEventsSentAt: row.conversionEventsSentAt, conversionFailedEventsSentAt: row.conversionFailedEventsSentAt, status: row.status });
      bump(channels, `${result.platform} / ${result.sourceKind}`);
      if (result.platform === "meta") {
        metaTotal += 1;
        const name = result.campaignName ?? (result.campaignId ? `#${result.campaignId}` : null);
        if (!name) metaNoCampaign += 1;
        else {
          bump(metaCampaigns, name);
          if (/^#?\d{8,}$/.test(name)) metaNumericOnly += 1;
          else if (GENERIC.test(name.trim())) metaGeneric += 1;
        }
        if (result.reasons.some(reason => reason.includes("click id ناقص"))) metaNoClickId += 1;
      } else if (result.campaignName) {
        bump(otherCampaigns, `${result.platform}: ${result.campaignName}`);
      }
      if (result.sourceKind === "referral") referralOnly += 1;
      if (result.sourceKind === "direct" || result.sourceKind === "unknown") {
        unattributed += 1;
        const userAgent = typeof attribution?.user_agent === "string" ? attribution.user_agent : "";
        if (IN_APP.test(userAgent)) unattributedInApp += 1;
      }
    }
    if (rows.length < 1000) break;
    cursor = rows[rows.length - 1]!.id;
  }
  console.log(JSON.stringify({
    window: { days, since: since.toISOString() },
    paidDonations: total,
    byPlatformAndKind: top(channels, 40),
    meta: {
      donations: metaTotal,
      withoutCampaignName: metaNoCampaign,
      campaignIsOnlyANumericId: metaNumericOnly,
      campaignNameIsGeneric: metaGeneric,
      withoutPlatformClickId: metaNoClickId,
      campaigns: top(metaCampaigns),
    },
    otherPaidCampaigns: top(otherCampaigns, 15),
    notAnAdProof: {
      externalReferralOnly: referralOnly,
      directOrUnknown: unattributed,
      ofWhichOpenedInAnAppBrowser: unattributedInApp,
    },
    note: "Counts only. Generic = names like Website/Donate that do not identify a campaign. An app browser (Facebook, Instagram, TikTok, WhatsApp) often strips the referrer, so part of 'direct' is likely social traffic.",
  }, null, 2));
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
