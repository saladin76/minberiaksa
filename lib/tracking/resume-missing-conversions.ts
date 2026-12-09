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
 */
const LOOK_BACK_MS = 6 * 24 * 60 * 60_000;
const SETTLE_MS = 10 * 60_000;
const MAX_PER_RUN = 25;

export async function resumeMissingConversions(now = new Date()): Promise<{ found: number; sent: number; stillMissing: number; gaveUp: number }> {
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
  return { found: owing.length, sent, stillMissing, gaveUp };
}
