export type SuppressionReason = "UNSUBSCRIBE" | "HARD_BOUNCE" | "COMPLAINT";
export type SuppressionScope = "MARKETING" | "ALL";

const RANK: Record<SuppressionReason, number> = { UNSUBSCRIBE: 1, HARD_BOUNCE: 2, COMPLAINT: 3 };

/**
 * What an address's suppression row should say after a new event for it.
 *
 * A later, weaker event must not loosen an earlier, stronger one: an address that complained or
 * hard-bounced (scope ALL, transactional mail blocked too) used to be rewritten to a plain
 * UNSUBSCRIBE (scope MARKETING) by a later unsubscribe, which let transactional mail resume to an
 * address that had rejected us. The stronger reason and the wider scope win; a tie takes the new event.
 */
export function mergeSuppression(
  existing: { reason: string; scope: string } | null,
  incoming: { reason: SuppressionReason; scope: SuppressionScope },
): { reason: SuppressionReason; scope: SuppressionScope } {
  if (!existing) return incoming;
  const existingReason = (existing.reason in RANK ? existing.reason : "UNSUBSCRIBE") as SuppressionReason;
  const reason = RANK[incoming.reason] >= RANK[existingReason] ? incoming.reason : existingReason;
  const scope: SuppressionScope = existing.scope === "ALL" || incoming.scope === "ALL" ? "ALL" : "MARKETING";
  return { reason, scope };
}
