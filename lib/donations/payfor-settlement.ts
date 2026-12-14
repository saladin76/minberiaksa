import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { runAfterResponse } from "@/lib/events/after-response";
import { dispatchDonationPaid } from "@/lib/events/dispatch";

function asJson(value: Record<string, unknown>): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function rawObject(raw: unknown): Record<string, unknown> {
  return typeof raw === "object" && raw ? (raw as Record<string, unknown>) : {};
}

/**
 * Marks a PayFor sale PAID from a bank inquiry's confirmed reply, and counts it
 * towards its campaigns/categories. This is the reconciliation sweep's recovery
 * path (`reconcile-unconfirmed.ts`) for a donation PayFor's own OrderInquiry now
 * confirms went through  2026-12-14, owner report: PayFor/Albaraka donations
 * that don't register. Unlike Albaraka, which has had this as a shared function
 * (`settleAlbarakaDonation`) since its recovery path was built, PayFor's only
 * settlement code lived inline in its 3DPay OK callback
 * (`app/api/payfor/3dpay/ok/route.ts`), which the sweep never runs  so a
 * PayFor approval whose ResponseHash failed verification (`PAYFOR_UNVERIFIED_APPROVAL`)
 * could never resolve itself, only a human reviewing it by hand.
 *
 * Deliberately simpler than `settleAlbarakaDonation`: PayFor donations in this
 * codebase never carry a subscriptionId or a mixed-cart link (neither exists in
 * the PayFor flow), so there is no plan-activation or split-payment bookkeeping
 * to replicate here. The 3DPay OK callback itself is untouched by this file  it
 * remains PayFor's primary, already-tested settlement path for the ordinary case
 * where the bank's own redirect comes back with a verifying signature.
 */
export async function settlePayForDonation(
  donationId: string,
  bankReply: Record<string, unknown>,
  extra: Record<string, unknown> = {}
): Promise<boolean> {
  const settled = await prisma.$transaction(
    async (tx) => {
      const fresh = await tx.donation.findUnique({
        where: { id: donationId },
        include: { items: true, categoryItems: true },
      });
      if (!fresh) return false;
      // A racing callback (or a second sweep run) may have already settled this.
      if (fresh.paidAt != null) return true;

      await tx.donation.update({
        where: { id: donationId },
        data: {
          status: "PAID",
          paidAt: new Date(),
          provider: "PAYFOR",
          providerProcReturnCode: bankReply.ProcReturnCode ? String(bankReply.ProcReturnCode) : null,
          providerTxnResult: bankReply.TxnResult ? String(bankReply.TxnResult) : "Success",
          providerAuthCode: bankReply.AuthCode ? String(bankReply.AuthCode) : null,
          providerHostRefNum: bankReply.HostRefNum ? String(bankReply.HostRefNum) : null,
          providerErrorMessage: null,
          providerRaw: asJson({ ...rawObject(fresh.providerRaw), ...extra, payforInquiry: bankReply }),
        },
      });

      for (const item of fresh.items) {
        await tx.campaign.update({
          where: { id: item.campaignId },
          data: { currentAmount: { increment: item.amountUSD ?? item.amount } },
        });
      }
      for (const item of fresh.categoryItems) {
        await tx.category.update({
          where: { id: item.categoryId },
          data: { currentAmount: { increment: item.amountUSD ?? item.amount } },
        });
      }
      return true;
    },
    { timeout: 30_000, maxWait: 10_000 }
  );

  if (settled) runAfterResponse(() => dispatchDonationPaid(donationId));
  return settled;
}
