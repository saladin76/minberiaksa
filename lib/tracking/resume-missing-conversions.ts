import { prisma } from "@/lib/prisma";
import { donationFieldEmpty } from "@/lib/donations/mongo-null";
import { firstBatch, rawCommand } from "@/lib/prisma-raw-command";
import { sendDonationServerConversions } from "@/lib/tracking/donation-conversion-server";
import { conversionRetryDue } from "@/lib/tracking/conversion-retry-policy";

/**
 * Sends the ad-platform conversions a paid donation still owes.
 *
 * `dispatchDonationPaid` sends Donate and Purchase to Meta (and the GA4 purchase) once, when the
 * payment settles. A network failure at that moment, or a process killed mid-send, left the
 * donation unreported for good: re-sending existed only as a button in the dashboard. This sweep
 * finds paid donations whose conversions are not all confirmed and sends what is missing.
 *
 * Nothing is sent twice: `sendDonationServerConversions` skips every event the ledger already has
 * as SENT and takes an atomic lease on the rest. Meta refuses events older than 7 days, so the
 * sweep looks back 6; the first ten minutes belong to the normal dispatch. A donation is retried
 * at most once every half hour and a limited number of times, then left for staff (logged).
 *
 * A donation whose `paidAt` is already older than `LOOK_BACK_MS` never enters the `owing` query
 * above  it fell out of the window before this sweep ever had a chance to resolve it, and (past
 * Meta's own 7-day cutoff) never will. That used to be silent: `gaveUp` only counted rows the
 * sweep had actually seen and retried past the cap, never rows that aged out of the window
 * entirely without a single retry (2026-12-14, background audit: no alert on this). `agedOut`
 * surfaces those so staff can see them and, if the donor can still be reached, send the receipt
 * or correction by hand  it is reported every run, same as `reconcileUnconfirmedDonations`'s
 * `staleUnconfirmed`, since nothing here ever resolves it automatically.
 */
const LOOK_BACK_MS = 6 * 24 * 60 * 60_000;
const SETTLE_MS = 10 * 60_000;
const MAX_PER_RUN = 25;
const MAX_AGED_OUT_REPORTED = 200;
/** Meta refuses events older than 7 days, so a donation that fell out of the 6-day retry window
 *  stays actionable (receipt/correction by hand) for one more day; beyond that it is history.
 *  Without this lower bound the report was dominated by every paid donation older than the
 *  `conversionEventsSentAt` field itself (added 2026-11-27), whose value is null by construction. */
const AGED_OUT_REPORT_MS = 24 * 60 * 60_000;

export async function resumeMissingConversions(now = new Date()): Promise<{ found: number; sent: number; stillMissing: number; gaveUp: number; agedOut: Array<{ donationId: string; ageDays: number }> }> {
  const nowMs = now.getTime();
  const owing = await prisma.donation.findMany({
    where: { AND: [{ status: "PAID", paidAt: { gte: new Date(nowMs - LOOK_BACK_MS), lte: new Date(nowMs - SETTLE_MS) } }, donationFieldEmpty("conversionEventsSentAt")] },
    orderBy: { paidAt: "asc" },
    take: MAX_PER_RUN * 4,
    select: { id: true },
  });
  let sent = 0, stillMissing = 0, gaveUp = 0, tried = 0;
  for (const { id } of owing) {
    if (tried >= MAX_PER_RUN) break;
    const rows = firstBatch(await prisma.$runCommandRaw(rawCommand({
      find: "ConversionEvent",
      filter: { platform: "META", channel: "server", eventId: { $in: [`donate_${id}`, `purchase_${id}`] } },
      projection: { updatedAt: 1, attempts: 1 },
      limit: 4,
    })));
    const due = conversionRetryDue(rows, nowMs);
    if (due === "wait") continue;
    if (due === "gave-up") { gaveUp++; continue; }
    tried++;
    const result = await sendDonationServerConversions(id);
    if (result.ok) sent++;
    else { stillMissing++; console.error("[conversion] still missing after retry", { donationId: id, reason: result.error ?? result.reason ?? null }); }
  }
  if (gaveUp) console.error("[conversion] donations left unreported after repeated retries", { count: gaveUp });

  const agedOutRows = await prisma.donation.findMany({
    where: { AND: [{ status: "PAID", paidAt: { gte: new Date(nowMs - LOOK_BACK_MS - AGED_OUT_REPORT_MS), lt: new Date(nowMs - LOOK_BACK_MS) } }, donationFieldEmpty("conversionEventsSentAt")] },
    orderBy: { paidAt: "desc" },
    take: MAX_AGED_OUT_REPORTED,
    select: { id: true, paidAt: true },
  });
  const agedOut = agedOutRows
    .filter((row): row is { id: string; paidAt: Date } => row.paidAt != null)
    .map((row) => ({ donationId: row.id, ageDays: Math.round((nowMs - row.paidAt.getTime()) / 86_400_000) }));

  return { found: owing.length, sent, stillMissing, gaveUp, agedOut };
}
