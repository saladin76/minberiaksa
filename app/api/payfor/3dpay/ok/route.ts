import { after, NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withDonationToken } from "@/lib/donations/access-token";
import { paymentPublicOrigin } from "@/lib/payment-public-origin";
import { isValidLocale } from "@/lib/locales";
// Donate (success) CAPI now fires server-side from `dispatchDonationPaid`
// the moment the donation flips to PAID  that's the only path that
// reliably catches donors whose browser never returns from 3DS (mobile
// tab killed, ad-blocker, slow network, no Pixel ID configured). The
// /success page still triggers /api/donations/:id/track-conversion as a
// fallback claim + to fire the browser Pixel using the same stable
// event_id so Meta dedupes browser ↔ server into one conversion.
// DonateFailed stays here so abandoned-card lookalike audiences still
// get the signal on bank rejects.
import { sendDonationFailedConversions } from "@/lib/tracking/donation-conversion-server";
import { dispatchDonationPaid, dispatchEvent } from "@/lib/events/dispatch";
import { mergePayForProviderRaw, PAYFOR_UNVERIFIED_APPROVAL, payForErrorMessage, redactPayForResponse, verifyPayForRequestEcho, verifyPayForResponseHash } from "@/lib/payfor";

export async function POST(req: NextRequest) {
  const origin = paymentPublicOrigin(req.url);
  // The bank posts here; follow the result page with GET, never replay its POST.
  const redirect = (url: URL) => NextResponse.redirect(url, 303);
  const { searchParams } = new URL(req.url);
  const donationId = searchParams.get("donationId") || "";
  const requestedLocale = (searchParams.get("locale") || "en").toLowerCase();
  const locale = isValidLocale(requestedLocale) ? requestedLocale : "en";

  if (!donationId) {
    return redirect(new URL(`/${locale}/donation-failed`, origin));
  }

  const form = await req.formData();
  const raw = Object.fromEntries(form.entries());

  // Log full bank response for debugging
  console.log("[PayFor OK] Bank response:", JSON.stringify(redactPayForResponse(raw), null, 2));

  const orderId = String(raw.OrderId || raw.orderId || "");
  const purchAmount = String(raw.PurchAmount || raw.purchAmount || "");
  const procReturnCode = String(raw.ProcReturnCode || raw.ProcReturnCode?.toString?.() || raw.procReturnCode || "");
  const txnResult = String(raw.TxnResult || raw.txnResult || "");
  const errorMessage = payForErrorMessage(raw);
  const authCode = String(raw.AuthCode || raw.authCode || "");
  const hostRefNum = String(raw.HostRefNum || raw.hostRefNum || "");

  try {
    const settle = () => prisma.$transaction(async (tx) => {
      const donation = await tx.donation.findUnique({
        where: { id: donationId },
        include: {
          items: true,
          categoryItems: true,
        },
      });
      if (!donation) return { ok: false as const, reason: "not_found" as const };

      // Idempotency: if already confirmed by a prior callback, just redirect to success
      if (donation.paidAt !== null) return { ok: true as const };

      /* Nothing changes without proof the callback is genuine and about this donation: the bank's
         signature, or our own request signature echoed back (3D-stage failures carry only that).
         A forged POST is ignored and the donor simply sees the failure page (owner, 2026-11-18). */
      const genuine = (orderId === donation.id || (!!donation.providerOrderId && orderId === donation.providerOrderId))
        && (verifyPayForResponseHash(raw, process.env.PAYFOR_MERCHANT_PASS) || verifyPayForRequestEcho(raw, process.env.PAYFOR_MERCHANT_PASS));
      if (!genuine) {
        console.error("[PayFor OK] callback not authenticated; donation left unchanged", { donationId: donation.id, procReturnCode });
        return { ok: false as const, reason: "unverified" as const };
      }

      /* The amount must be the one we asked the bank for. `payforRequest` was
         snapshotted at initiate; the FX conversion is deliberately not re-run
         here, because rates move and a legitimate payment would then look
         tampered with. Compared as numbers so "10.00" and "10.0" agree. */
      const snapshot =
        typeof donation.providerRaw === "object" && donation.providerRaw
          ? ((donation.providerRaw as Record<string, unknown>).payforRequest as
              | { purchAmount?: string }
              | undefined)
          : undefined;
      const expectedAmount = Number(snapshot?.purchAmount);
      const returnedAmount = Number(purchAmount);
      if (
        Number.isFinite(expectedAmount) &&
        Number.isFinite(returnedAmount) &&
        expectedAmount !== returnedAmount
      ) {
        await tx.donation.update({
          where: { id: donation.id },
          data: {
            status: "FAILED",
            provider: "PAYFOR",
            providerProcReturnCode: procReturnCode || null,
            providerTxnResult: txnResult || null,
            providerErrorMessage: `Amount mismatch (expected ${expectedAmount}, got ${returnedAmount})`,
            providerRaw: mergePayForProviderRaw(donation.providerRaw, raw) as Prisma.InputJsonValue,
          },
        });
        return { ok: false as const, reason: "order_mismatch" as const };
      }

      // Basic linkage check
      if (donation.providerOrderId && orderId && donation.providerOrderId !== orderId) {
        await tx.donation.update({
          where: { id: donation.id },
          data: {
            status: "FAILED",
            provider: "PAYFOR",
            providerProcReturnCode: procReturnCode || null,
            providerTxnResult: txnResult || null,
            providerAuthCode: authCode || null,
            providerHostRefNum: hostRefNum || null,
            providerErrorMessage: `OrderId mismatch`,
            providerRaw: mergePayForProviderRaw(donation.providerRaw, raw) as Prisma.InputJsonValue,
          },
        });
        return { ok: false as const, reason: "order_mismatch" as const };
      }

      const isSuccess = procReturnCode === "00" || txnResult.toLowerCase() === "success";
      if (!isSuccess) {
        await tx.donation.update({
          where: { id: donation.id },
          data: {
            status: "FAILED",
            provider: "PAYFOR",
            providerProcReturnCode: procReturnCode || null,
            providerTxnResult: txnResult || null,
            providerAuthCode: authCode || null,
            providerHostRefNum: hostRefNum || null,
            providerErrorMessage: errorMessage || "Payment failed",
            providerRaw: mergePayForProviderRaw(donation.providerRaw, raw) as Prisma.InputJsonValue,
          },
        });
        return { ok: false as const, reason: "failed" as const };
      }

      /* An approval only counts when the bank signed it. A response that says
         "00" but fails the hash is not proof of payment: the donation stays
         unconfirmed (never FAILED, so a genuine charge can still be reconciled
         by hand) and the response is kept for that check. */
      if (!verifyPayForResponseHash(raw, process.env.PAYFOR_MERCHANT_PASS)) {
        console.error("[PayFor OK] ResponseHash did not verify; donation left unconfirmed", { donationId: donation.id, procReturnCode });
        await tx.donation.update({
          where: { id: donation.id },
          data: {
            providerErrorMessage: PAYFOR_UNVERIFIED_APPROVAL,
            providerRaw: mergePayForProviderRaw(donation.providerRaw, raw) as Prisma.InputJsonValue,
          },
        });
        return { ok: false as const, reason: "unverified" as const };
      }

      await tx.donation.update({
        where: { id: donation.id },
        data: {
          status: "PAID",
          paidAt: new Date(),
          provider: "PAYFOR",
          providerProcReturnCode: procReturnCode || null,
          providerTxnResult: txnResult || null,
          providerAuthCode: authCode || null,
          providerHostRefNum: hostRefNum || null,
          providerErrorMessage: null,
          providerRaw: mergePayForProviderRaw(donation.providerRaw, raw) as Prisma.InputJsonValue,
        },
      });

      // Apply increments only on confirmed payment
      for (const item of donation.items) {
        await tx.campaign.update({
          where: { id: item.campaignId },
          data: { currentAmount: { increment: item.amountUSD ?? item.amount } },
        });
      }
      for (const item of donation.categoryItems) {
        await tx.category.update({
          where: { id: item.categoryId },
          data: { currentAmount: { increment: item.amountUSD ?? item.amount } },
        });
      }

      return { ok: true as const, accessToken: donation.accessToken };
    });

    /* A write conflict (P2034) rolls the whole transaction back, so the bank's approval
       would be lost and the donor sent to the failure page although the card was charged.
       Retrying is safe: every attempt re-reads paidAt, so campaign totals never double-count. */
    let result: Awaited<ReturnType<typeof settle>> | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        result = await settle();
        break;
      } catch (error) {
        if ((error as { code?: string })?.code !== "P2034" || attempt === 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
      }
    }
    if (!result) throw new Error("PAYFOR_CALLBACK_RETRY_EXHAUSTED");

    if (result.ok) {
      after(() => dispatchDonationPaid(donationId));
      return redirect(new URL(withDonationToken(`/${locale}/success/${donationId}`, result.accessToken), origin));
    }
    if (result.reason === "failed") {
      after(async () => {
        await Promise.allSettled([
          dispatchEvent("DONATION_FAILED", { donationId }),
          sendDonationFailedConversions(donationId),
        ]);
      });
    }
    if (result.reason === "order_mismatch") {
      after(() => sendDonationFailedConversions(donationId));
    }

    return redirect(
      new URL(`/${locale}/donation-failed?donationId=${encodeURIComponent(donationId)}`, origin)
    );
  } catch (e) {
    console.error("PayFor OK callback error:", e);
    return redirect(
      new URL(`/${locale}/donation-failed?donationId=${encodeURIComponent(donationId)}`, origin)
    );
  }
}

