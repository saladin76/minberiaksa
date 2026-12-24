/**
 * The site-wide card-testing alarm (owner, 2026-12-24).
 *
 * That evening 38 stolen or test cards were tried in ten minutes, each from its
 * own address with its own e-mail. Every per-key limit saw one attempt per key
 * and stayed quiet, and the site-wide limit in `lib/security/card-attempts.ts`
 * (40 declines in 15 minutes) sat just above the total. What such a run cannot
 * hide is that many DIFFERENT donors fail at the same moment, so that is what
 * is counted here.
 *
 * Distinct donors, not failures: one donor retrying a refused card five times
 * is a person having a bad evening and must never set this off.
 */

export const ATTACK_WINDOW_MS = 5 * 60_000;
export const ATTACK_HOLD_MS = 30 * 60_000;
export const DEFAULT_ATTACK_DONORS = 6;

export type CardFailure = {
  donorId: string;
  createdAt: Date;
  /** Automatic renewals fail in batches when the scheduler runs; they are not visitors. */
  billingReason?: string | null;
  providerTxnType?: string | null;
};

/** The threshold from the environment. Anything unusable, or low enough to trip on ordinary declines, is ignored. */
export function attackDonorThreshold(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 3 ? parsed : DEFAULT_ATTACK_DONORS;
}

function isRenewal(row: CardFailure): boolean {
  return Boolean(row.billingReason?.startsWith("subscription_")) ||
    row.providerTxnType === "RecurringSale" || row.providerTxnType === "RecurringCapture";
}

/**
 * When the alarm stops holding, or null when it is not raised. Derived from the
 * failures alone, so it needs no stored state, agrees across both PM2 workers
 * and always lifts by itself.
 */
export function cardAttackUntil(failures: CardFailure[], now: number, threshold: number): number | null {
  const rows = failures
    .filter((row) => !isRenewal(row) && row.createdAt.getTime() <= now)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  let from = 0;
  let raisedAt: number | null = null;
  const inWindow = new Map<string, number>();
  for (const row of rows) {
    const at = row.createdAt.getTime();
    inWindow.set(row.donorId, (inWindow.get(row.donorId) ?? 0) + 1);
    while (rows[from].createdAt.getTime() < at - ATTACK_WINDOW_MS) {
      const donor = rows[from++].donorId;
      const left = (inWindow.get(donor) ?? 1) - 1;
      if (left) inWindow.set(donor, left); else inWindow.delete(donor);
    }
    if (inWindow.size >= threshold) raisedAt = at;
  }
  if (raisedAt === null) return null;
  const until = raisedAt + ATTACK_HOLD_MS;
  return until > now ? until : null;
}
