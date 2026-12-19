import "server-only";
import { prisma } from "@/lib/prisma";

/**
 * The index behind the retry-chain ceiling in `app/api/donations/[id]/retry`.
 *
 * `@@index([retryRootId])` in schema.prisma only reaches MongoDB through
 * `prisma db push`, and the production deploy runs `prisma generate` + `next
 * build` — never a push. Without the index every retry would scan the whole
 * Donation collection, which on a site that has just absorbed tens of thousands
 * of failed card-testing attempts is both slow and a lever an attacker could
 * lean on. So it is created at runtime, the same way
 * `lib/tracking/conversion-event-indexes.ts` does for ConversionEvent.
 *
 * Memoised, and never throws: a donation must not fail because an index could
 * not be created. A failed attempt clears the cache so the next call retries.
 */

let ready: Promise<boolean> | null = null;

export async function ensureDonationRetryChainIndex(): Promise<boolean> {
  if (!ready) {
    ready = (async () => {
      try {
        await prisma.$runCommandRaw({
          createIndexes: "Donation",
          indexes: [{ key: { retryRootId: 1 }, name: "donation_retry_root_lookup" }],
        });
        return true;
      } catch (error) {
        console.error("[retry-chain-index] failed", error);
        return false;
      }
    })();
  }
  const result = await ready;
  if (!result) ready = null;
  return result;
}
