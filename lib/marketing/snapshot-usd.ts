import { normalizeCurrencyCode } from "@/lib/exchange/convert";

/**
 * Converts ad-platform figures (spend, reported conversion value) to USD for the reconciliation.
 *
 * The platform reports in the ad account's own currency (TRY, EUR…), while the site's revenue is
 * USD. They were added together as if the same unit, so ROAS and the gap were wrong for any account
 * that is not billed in dollars. `unconverted` names the currencies a rate was missing for, so the
 * screen can say so instead of presenting an unconverted number as USD.
 */
export function snapshotUsdConverter(rates: Record<string, number> | null | undefined) {
  const unconverted = new Set<string>();
  const toUsd = (amount: number | null | undefined, currency: string | null | undefined): number => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n === 0) return 0;
    const code = normalizeCurrencyCode(currency);
    if (code === "USD") return n;
    const rate = rates?.[code];
    if (rate && Number.isFinite(rate) && rate > 0) return n / rate;
    unconverted.add(code);
    return n;
  };
  return { toUsd, unconverted };
}

/**
 * Whether an ad-level snapshot should add its figures to the bucket it matched.
 *
 * Campaign snapshots already carry each campaign's full spend and conversions. An ad snapshot that
 * lands in a campaign-level (or UTM-name) bucket would add the same money a second time, doubling
 * that row's spend and skewing its ROAS. Only an ad-level bucket (`ad:<id>`) takes ad figures, or a
 * bucket whose campaign has no campaign snapshot to begin with.
 */
export function adSnapshotAddsToBucket(bucketKey: string, campaignId: string | null | undefined, campaignsWithSnapshot: ReadonlySet<string>): boolean {
  if (bucketKey.startsWith("ad:")) return true;
  return !campaignId || !campaignsWithSnapshot.has(campaignId);
}
