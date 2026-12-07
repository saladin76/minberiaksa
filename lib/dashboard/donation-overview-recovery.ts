import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * A recovery changes ONLY the dashboard presentation of a FAILED attempt.
 * It never changes its payment status, donor ownership, gateway ledger or
 * accounting/attribution records.
 *
 * A matching settled checkout must be a NEW, one-time card donation from the
 * same donor and gateway, with the SAME non-empty provider order reference,
 * plus identical allocation and amount, created within 30 minutes. Similar
 * amount/time/project is NOT proof of the same checkout: separate donations
 * must remain visible until a provider-confirmed identity links them.
 */
export const DONATION_RECOVERY_WINDOW_MS = 30 * 60 * 1000;

const recoverySelect = {
  id: true,
  donorId: true,
  status: true,
  paidAt: true,
  createdAt: true,
  subscriptionId: true,
  paymentMethod: true,
  provider: true,
  providerOrderId: true,
  overviewRecoveredByDonationId: true,
  amount: true,
  totalAmount: true,
  currency: true,
  teamSupport: true,
  fees: true,
  coverFees: true,
  items: {
    select: {
      campaignId: true,
      amount: true,
      shareCount: true,
      giftRecipientName: true,
      giftRecipientEmail: true,
      giftRecipientPhone: true,
      giftMessage: true,
      giftChannels: true,
      giftShowAmount: true,
    },
  },
  categoryItems: { select: { categoryId: true, amount: true } },
  waqfItems: {
    select: { unit: true, count: true, amount: true, donorName: true, onBehalf: true },
  },
} as const satisfies Prisma.DonationSelect;

export type RecoveryDonation = Prisma.DonationGetPayload<{ select: typeof recoverySelect }>;

const toMinor = (amount: number) =>
  Number.isFinite(amount) ? Math.round(amount * 100) : null;

function allocationSignature(row: RecoveryDonation): string | null {
  const lines = [
    ...row.items.map((item) =>
      JSON.stringify(["campaign", item.campaignId, toMinor(item.amount), item.shareCount ?? null,
        item.giftRecipientName ?? "", item.giftRecipientEmail ?? "",
        item.giftRecipientPhone ?? "", item.giftMessage ?? "",
        [...(item.giftChannels ?? [])].sort(), item.giftShowAmount !== false])),
    ...row.categoryItems.map((item) =>
      JSON.stringify(["category", item.categoryId, toMinor(item.amount)])),
    ...row.waqfItems.map((item) =>
      JSON.stringify(["waqf", item.unit, item.count, toMinor(item.amount), item.donorName, item.onBehalf])),
  ];
  if (lines.length === 0) return null;
  return JSON.stringify(lines.sort());
}

export function isRecoveredFailedAttempt(
  failed: RecoveryDonation,
  settled: RecoveryDonation,
): boolean {
  if (
    failed.id === settled.id ||
    failed.status !== "FAILED" ||
    failed.paidAt !== null ||
    failed.overviewRecoveredByDonationId != null ||
    settled.status !== "PAID" ||
    settled.paidAt === null ||
    failed.donorId !== settled.donorId ||
    failed.subscriptionId !== null ||
    settled.subscriptionId !== null ||
    failed.paymentMethod !== "CARD" ||
    settled.paymentMethod !== "CARD" ||
    !failed.provider ||
    failed.provider !== settled.provider ||
    !failed.providerOrderId ||
    !settled.providerOrderId ||
    failed.providerOrderId !== settled.providerOrderId ||
    failed.currency !== settled.currency ||
    failed.coverFees !== settled.coverFees
  ) return false;
  for (const field of ["amount", "totalAmount", "teamSupport", "fees"] as const) {
    const first = toMinor(failed[field]);
    const second = toMinor(settled[field]);
    if (first === null || second === null || first !== second) return false;
  }
  const delta = settled.createdAt.getTime() - failed.createdAt.getTime();
  if (
    !Number.isFinite(delta) ||
    delta < 0 ||
    delta > DONATION_RECOVERY_WINDOW_MS ||
    settled.paidAt.getTime() < failed.createdAt.getTime()
  ) return false;
  const fingerprint = allocationSignature(failed);
  return fingerprint !== null && fingerprint === allocationSignature(settled);
}

/**
 * Never infer a recovery if the bank-order reference belongs to multiple
 * failed rows, even when their contents differ. Split/mixed-cart records can
 * legitimately share a payment reference without representing retries.
 */
export function uniqueRecoveredFailedAttemptIds(
  candidates: RecoveryDonation[], settled: RecoveryDonation,
): string[] {
  return candidates.length === 1 && isRecoveredFailedAttempt(candidates[0], settled)
    ? [candidates[0].id]
    : [];
}

/**
 * Idempotent, display-only write AFTER a provider-verified settlement.
 * Fails closed if any other successful or failed row uses the same order
 * reference. A dashboard operator can always inspect raw FAILED attempts.
 */
export async function linkRecoveredFailedAttempts(
  paidDonationId: string,
  options: { dryRun?: boolean } = {},
): Promise<{ recoveredIds: string[] }> {
  const settled = await prisma.donation.findUnique({
    where: { id: paidDonationId },
    select: recoverySelect,
  });
  if (
    !settled ||
    settled.status !== "PAID" ||
    settled.paidAt === null ||
    settled.subscriptionId !== null ||
    settled.paymentMethod !== "CARD" ||
    !settled.provider ||
    !settled.providerOrderId ||
    allocationSignature(settled) === null
  ) return { recoveredIds: [] };

  // A gateway reference must be globally unambiguous, even across donors,
  // currencies and dates. Shared mixed-cart payments can have independent
  // financial rows; a reference reused anywhere cannot prove a retry.
  // Query at most two records to fail closed without scanning large histories.
  const settledWithOrder = await prisma.donation.findMany({
    where: {
      status: "PAID",
      provider: settled.provider,
      providerOrderId: settled.providerOrderId,
    },
    select: { id: true },
    take: 2,
  });
  if (settledWithOrder.length !== 1 || settledWithOrder[0].id !== settled.id) {
    return { recoveredIds: [] };
  }

  const failed = await prisma.donation.findMany({
    where: {
      status: "FAILED",
      providerOrderId: settled.providerOrderId,
      provider: settled.provider,
      // Do not filter by date, donor, currency or recovery marker here:
      // every FAILED row sharing this provider reference is an ambiguity.
    },
    select: recoverySelect,
    // A second failed row sharing the bank reference makes any link ambiguous.
    take: 2,
  });
  const recoveredIds = uniqueRecoveredFailedAttemptIds(failed, settled);
  if (!recoveredIds.length || options.dryRun) return { recoveredIds };

  const update = await prisma.donation.updateMany({
    where: {
      id: { in: recoveredIds },
      donorId: settled.donorId,
      providerOrderId: settled.providerOrderId,
      status: "FAILED",
      OR: [
        { overviewRecoveredByDonationId: null },
        { overviewRecoveredByDonationId: { isSet: false } },
      ],
    },
    data: { overviewRecoveredByDonationId: settled.id },
  });
  return { recoveredIds: update.count === 1 ? recoveredIds : [] };
}

/* ── Superseded attempts (owner decision, 2026-12-07) ─────────────────────────────────────────────
 * The strict match above proves "the same checkout, retried". It almost never fires: a retry gets a
 * new bank order reference, and donors often change the amount, the project or the gateway. The
 * dashboard therefore listed, and counted as failures, attempts by donors who did donate minutes later.
 *
 * Rule: a FAILED attempt is superseded when the SAME donor completes ANY donation within 24 hours
 * after it. Amount, project and gateway need not match. Automatic renewals are left out on both
 * sides: the donor took no action in them, so a failed renewal still needs follow-up and a successful
 * one says nothing about an earlier manual attempt.
 *
 * Like the match above this is display bookkeeping only (the same overviewRecoveredByDonationId
 * marker). The attempt keeps its FAILED status, stays in the donor's own history and in the gateway
 * failure analysis, and nothing about the payment, the ledger or attribution changes.
 */
export const SUPERSEDED_ATTEMPT_WINDOW_MS = 24 * 60 * 60 * 1000;

export type SupersedeRow = {
  id: string;
  donorId: string;
  status: string;
  paidAt: Date | null;
  createdAt: Date;
  billingReason?: string | null;
  providerTxnType?: string | null;
  overviewRecoveredByDonationId?: string | null;
};

const supersedeSelect = {
  id: true, donorId: true, status: true, paidAt: true, createdAt: true,
  billingReason: true, providerTxnType: true, overviewRecoveredByDonationId: true,
} as const satisfies Prisma.DonationSelect;

const isAutomaticRenewal = (row: SupersedeRow) =>
  row.billingReason === "subscription_cycle" || row.providerTxnType === "RecurringSale";

export function isSupersededFailedAttempt(failed: SupersedeRow, settled: SupersedeRow): boolean {
  if (
    failed.id === settled.id ||
    failed.status !== "FAILED" ||
    failed.paidAt != null ||
    failed.overviewRecoveredByDonationId != null ||
    settled.status !== "PAID" ||
    settled.paidAt == null ||
    failed.donorId !== settled.donorId ||
    isAutomaticRenewal(failed) ||
    isAutomaticRenewal(settled)
  ) return false;
  const delta = settled.paidAt.getTime() - failed.createdAt.getTime();
  return Number.isFinite(delta) && delta >= 0 && delta <= SUPERSEDED_ATTEMPT_WINDOW_MS;
}

/** Idempotent. Marks the donor's failed attempts of the 24 hours before this settled donation. */
export async function linkSupersededFailedAttempts(
  paidDonationId: string,
  options: { dryRun?: boolean } = {},
): Promise<{ supersededIds: string[] }> {
  const settled = await prisma.donation.findUnique({ where: { id: paidDonationId }, select: supersedeSelect });
  if (!settled || settled.status !== "PAID" || settled.paidAt == null || isAutomaticRenewal(settled)) return { supersededIds: [] };
  const candidates = await prisma.donation.findMany({
    where: {
      donorId: settled.donorId,
      status: "FAILED",
      createdAt: { gte: new Date(settled.paidAt.getTime() - SUPERSEDED_ATTEMPT_WINDOW_MS), lte: settled.paidAt },
    },
    select: supersedeSelect,
    take: 200,
  });
  const supersededIds = candidates.filter((row) => isSupersededFailedAttempt(row, settled)).map((row) => row.id);
  if (!supersededIds.length || options.dryRun) return { supersededIds };
  await prisma.donation.updateMany({
    where: {
      id: { in: supersededIds },
      donorId: settled.donorId,
      status: "FAILED",
      OR: [{ overviewRecoveredByDonationId: null }, { overviewRecoveredByDonationId: { isSet: false } }],
    },
    data: { overviewRecoveredByDonationId: settled.id },
  });
  return { supersededIds };
}
