import { prisma } from "@/lib/prisma";

/**
 * A "RENDERED" row is a delivery mid-flight: created, but not yet marked SENT/FAILED/SKIPPED.
 * Every code path that creates one (campaign sends, automatic/transactional dispatch, conversation
 * replies, smart-WhatsApp, system email, and retry's own re-renders) resolves it within a few minutes
 * at most — the campaign executor's own per-run budget is 3.5 minutes and its campaign lease is 5
 * minutes. If the process is killed (not a normal thrown error, which is already caught and marked)
 * between creating the row and marking its outcome, the row is stranded at RENDERED forever: it is
 * deliberately excluded from PROCESSED_STATUSES' resend check (correct, avoids duplicate sends) but
 * that same exclusion means RETRYABLE_STATUSES never includes it either, so it is invisible to every
 * retry list and button in the dashboard.
 *
 * This sweep is origin-agnostic on purpose: it does not care which of the paths above created the
 * row. A row still genuinely RENDERED well past any realistic processing time is stuck, not merely
 * slow, regardless of what created it. Recovering it means flipping it to FAILED with a distinguishing
 * errorMessage — FAILED is already in RETRYABLE_STATUSES, so the row becomes visible and retryable
 * through the existing retry UI/candidate-listing without this sweep having to know anything about
 * retry logic itself, and without widening RETRYABLE_STATUSES (which would risk a genuinely in-flight
 * row being retried out from under its own send).
 *
 * The age guard is a conditional updateMany keyed on the row still being RENDERED at write time, so a
 * row that completes in the instant between the scan and the write is never clobbered.
 */
export const STUCK_RENDERED_THRESHOLD_MS = 20 * 60 * 1000; // 20 minutes: well past the 3.5-minute run budget and 5-minute campaign lease.
// Flipping a stuck row to FAILED tells us nothing about whether the provider actually
// received it before the crash  that is exactly the uncertainty checkRetryRecipient
// already guards against for SEND_THREW/NETWORK_ERROR/TIMEOUT/HTTP_5xx (it refuses to
// retry and reports DELIVERY_OUTCOME_UNCERTAIN instead). Using that same prefix here,
// rather than inventing an unrelated label, means a recovered row gets that guard too
// instead of looking like an ordinary, safely-retryable failure.
export const STUCK_RENDERED_ERROR_MESSAGE = "DELIVERY_OUTCOME_UNCERTAIN: stuck RENDERED row recovered after timeout";

export type StuckRenderedRecoveryResult = { scanned: number; recovered: string[] };

export async function recoverStuckRenderedDeliveries(
  opts: { olderThanMs?: number; limit?: number } = {}
): Promise<StuckRenderedRecoveryResult> {
  if (!process.env.DATABASE_URL) return { scanned: 0, recovered: [] };
  const cutoff = new Date(Date.now() - (opts.olderThanMs ?? STUCK_RENDERED_THRESHOLD_MS));
  const limit = Math.min(opts.limit ?? 200, 500);
  let rows: { id: string }[];
  try {
    rows = await prisma.communicationDelivery.findMany({
      where: { status: "RENDERED", createdAt: { lt: cutoff } },
      select: { id: true },
      take: limit,
    });
  } catch (error) {
    console.error("recoverStuckRenderedDeliveries: scan failed", error);
    return { scanned: 0, recovered: [] };
  }
  const recovered: string[] = [];
  for (const { id } of rows) {
    try {
      // Only flips a row that is STILL RENDERED at the moment of the write, so a row that
      // completes in the instant between the scan above and this write is never clobbered.
      const claimed = await prisma.communicationDelivery.updateMany({
        where: { id, status: "RENDERED" },
        data: { status: "FAILED", errorMessage: STUCK_RENDERED_ERROR_MESSAGE, failedAt: new Date() },
      });
      if (claimed.count > 0) recovered.push(id);
    } catch (error) {
      console.error("recoverStuckRenderedDeliveries: recovering delivery failed", { id, error });
    }
  }
  return { scanned: rows.length, recovered };
}
