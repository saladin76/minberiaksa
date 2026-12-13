import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { prisma } from "@/lib/prisma";
import {
  albarakaConfig,
  albarakaExpiryFromStored,
  albarakaOrderId,
  albarakaRecurringConfig,
  buildAlbaraka3DForm,
  isAlbarakaConfigured,
  isAlbarakaRecurringEnabled,
  isStoredCardExpired,
  isValidBankExpiry,
  isValidCardNumber,
} from "@/lib/albaraka";
import { decryptCard, detectCardType, encryptCard } from "@/lib/card-crypto";
import { paymentPublicOrigin } from "@/lib/payment-public-origin";
import { isValidLocale } from "@/lib/locales";
import { cardVerificationHash, cardVerificationToken, storedCardDigest } from "@/lib/donations/subscription-card-verification";
import { resolveAlbarakaChargeAmount } from "@/lib/donations/albaraka-new-signup-charge";
import { isNewSignup3dsTestDonor } from "@/lib/donations/albaraka-new-signup-3ds-test";
import { mixedCheckoutParent, mixedCheckoutPayment } from "@/lib/donations/mixed-cart";
import { checkCardAttempt } from "@/lib/security/card-attempts";
import { clientKey, hit } from "@/lib/ai/concierge/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Calls no bank endpoint itself (only builds the 3D form), but kept alongside
// the other Albaraka routes that do, for the same Vercel static-IP reasons.
export const preferredRegion = "sin1";

/**
 * POST /api/albaraka/new-signup-3ds/initiate
 *
 * TEST-ONLY, owner-account-only path (see `lib/donations/albaraka-new-signup-3ds-test.ts`):
 * a real bank-side 3DS authentication for a brand NEW daily/Friday/monthly
 * recurring signup's card, BEFORE its first charge. Everything about how the
 * charge itself works is unchanged  this only inserts an authentication step
 * ahead of it:
 *
 *   - the donation and subscription are created exactly as for every other
 *     donor, by the existing, untouched `/api/cart/payment`;
 *   - the first charge, once this authentication succeeds, is still a plain
 *     2D `/Sale` on `albaraka2DConfig()`'s terminal (`chargeFirstInstalmentAfterNewSignupVerification`
 *     in `lib/donations/albaraka-new-signup-charge.ts`), fired from the
 *     callback this verification returns to, not from here;
 *   - every later renewal still goes through the untouched cron in
 *     `lib/donations/albaraka-recurring.ts`.
 *
 * The server-side gate below is the only thing that may ever enable this for
 * a real donor: if `ALBARAKA_NEW_SUB_3DS_TEST_DONOR_EMAILS` is unset or does
 * not contain this signed-in donor's current email, this route behaves
 * exactly as if it did not exist (a plain 404), whatever the request body
 * claims.
 */
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  // The single server-side gate for this entire test feature. Nothing past
  // this point is reachable by any donor not on the allowlist.
  if (!(await isNewSignup3dsTestDonor(session.user.id))) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  const body = await req.json().catch(() => null);
  const donationId = String(body?.donationId || "").trim();
  const subscriptionId = String(body?.subscriptionId || "").trim();
  if (!/^[a-f0-9]{24}$/i.test(donationId) || !/^[a-f0-9]{24}$/i.test(subscriptionId)) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const origin = paymentPublicOrigin(req.url);
  if (req.headers.get("origin") && req.headers.get("origin") !== origin) return NextResponse.json({ error: "INVALID_ORIGIN" }, { status: 403 });

  const limit = hit(clientKey(req.headers, `new-signup-3ds:${session.user.id}`), 5, 15 * 60_000);
  if (!limit.ok) return NextResponse.json({ error: "TOO_MANY_ATTEMPTS" }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } });

  try {
    const [donation, plan] = await Promise.all([
      prisma.donation.findFirst({ where: { id: donationId, donorId: session.user.id } }),
      prisma.subscription.findFirst({ where: { id: subscriptionId, donorId: session.user.id } }),
    ]);
    if (!donation || !plan) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

    // Only a brand-new plan's very first instalment: never a renewal, never an
    // already-active plan (that is what `/api/users/me/subscriptions/[id]/card`
    // is for), never Ramadan, never a mixed one-time+recurring basket (out of
    // scope for this test  the normal checkout flow handles those).
    if (
      donation.subscriptionId !== plan.id ||
      donation.paidAt != null ||
      donation.status === "FAILED" ||
      plan.paymentCardId != null ||
      plan.status !== "ACTIVE" ||
      (plan.provider != null && plan.provider !== "ALBARAKA") ||
      plan.frequency == null ||
      plan.frequency === "RAMADAN" ||
      !["DAILY", "FRIDAY", "MONTHLY"].includes(plan.frequency) ||
      mixedCheckoutParent(donation.providerRaw) ||
      mixedCheckoutPayment(donation.providerRaw)
    ) {
      return NextResponse.json({ error: "NOT_ELIGIBLE_FOR_TEST_VERIFICATION" }, { status: 409 });
    }

    const cfg = albarakaConfig();
    if (!isAlbarakaConfigured(cfg) || !isAlbarakaRecurringEnabled(albarakaRecurringConfig()) || !/^https:\/\//.test(cfg.tdsUrl)) {
      return NextResponse.json({ error: "BANK_AUTHENTICATION_UNAVAILABLE" }, { status: 503 });
    }

    const cvv = String(body?.card?.cvv || "").replace(/\D/g, "");
    if (!/^\d{3,4}$/.test(cvv)) return NextResponse.json({ error: "Invalid security code", code: "INVALID_CARD_CVC" }, { status: 400 });

    let cardId: string;
    let cardNo: string;
    let expireDate: string;
    let holderName: string;

    const savedCardId = String(body?.savedCardId || "").trim();
    if (savedCardId) {
      const saved = await prisma.creditCard.findFirst({ where: { id: savedCardId, userId: session.user.id } });
      if (!saved || isStoredCardExpired(saved.expiryDate)) return NextResponse.json({ error: "CARD_UNAVAILABLE" }, { status: 400 });
      try {
        cardNo = decryptCard(saved.cardNumber).replace(/\D/g, "");
      } catch {
        return NextResponse.json({ error: "CARD_UNAVAILABLE" }, { status: 400 });
      }
      expireDate = albarakaExpiryFromStored(saved.expiryDate);
      holderName = saved.cardholderName ?? "";
      cardId = saved.id;
    } else {
      const number = String(body?.card?.number || "").replace(/\D/g, "");
      const expiryDigits = String(body?.card?.expiry || "").replace(/\D/g, "");
      expireDate = expiryDigits.length === 4 ? `${expiryDigits.slice(2, 4)}${expiryDigits.slice(0, 2)}` : "";
      holderName = String(body?.card?.holder || "").trim().replace(/\s+/g, " ").slice(0, 50);
      if (!number || !isValidCardNumber(number)) return NextResponse.json({ error: "Invalid card number", code: "INVALID_CARD_NUMBER" }, { status: 400 });
      if (!isValidBankExpiry(expireDate)) return NextResponse.json({ error: "Card expiry date is invalid or in the past", code: "INVALID_CARD_EXPIRY" }, { status: 400 });
      const attempt = await checkCardAttempt(req.headers, number, "ALBARAKA");
      if (!attempt.ok) return NextResponse.json({ error: "Too many payment attempts. Please try again later.", code: "TOO_MANY_ATTEMPTS" }, { status: 429, headers: { "Retry-After": String(attempt.retryAfterSeconds) } });
      cardNo = number;
      // Stored now (encrypted, no CVC kept  PCI DSS 3.3.1), but NOT linked to
      // the subscription yet: `completeSubscriptionCardVerification` only
      // links it once the bank has actually confirmed the 3DS authentication.
      const created = await prisma.creditCard.create({
        // Stored as MM/YY, matching every other card-creation path in the codebase
        // (e.g. `/api/albaraka/3d/initiate`)  `expiryDigits` is MMYY as typed, so
        // this is the straight slice, not the bank's reversed YYMM order used below.
        data: { userId: session.user.id, cardNumber: encryptCard(number), cardType: detectCardType(number), expiryDate: `${expiryDigits.slice(0, 2)}/${expiryDigits.slice(2, 4)}`, cvc: "", cardholderName: holderName || null, nickname: "recurring" },
        select: { id: true },
      });
      cardId = created.id;
    }

    const card = await prisma.creditCard.findUnique({ where: { id: cardId } });
    if (!card) return NextResponse.json({ error: "CARD_UNAVAILABLE" }, { status: 400 });

    const { amount: amountMinor, currencyCode } = await resolveAlbarakaChargeAmount(donation.totalAmount, donation.currency);
    if (amountMinor <= 0) return NextResponse.json({ error: "INVALID_AUTHORIZATION_AMOUNT" }, { status: 409 });

    const locale = isValidLocale(body?.locale) ? body.locale : "en";
    const token = cardVerificationToken();
    const orderId = albarakaOrderId();
    const row = await prisma.subscriptionCardVerification.create({
      data: {
        subscriptionId: plan.id, donorId: session.user.id, paymentCardId: card.id, oldPaymentCardId: null,
        orderId, tokenHash: cardVerificationHash(token), cardDigest: storedCardDigest(card),
        amount: plan.amount, currency: plan.currency, frequency: plan.frequency, teamSupport: plan.teamSupport, coverFees: plan.coverFees,
        amountMinor, currencyCode, merchantNo: cfg.merchantNo, terminalNo: cfg.terminalNo,
        // Already set by `/api/cart/payment` for a freshly created plan; carried
        // through unchanged so `completeSubscriptionCardVerification`'s match
        // requires exactly this value rather than requiring it to be null.
        nextBillingDate: plan.nextBillingDate,
        expiresAt: new Date(Date.now() + 15 * 60_000),
        consentSnapshot: { version: 1, scope: "NEW_SUBSCRIPTION_FIRST_CARD", subscriptionId: plan.id, amount: plan.amount, currency: plan.currency, frequency: plan.frequency, locale, confirmedAt: new Date().toISOString(), noImmediateCharge: true },
      },
    });

    const fields = buildAlbaraka3DForm(
      {
        orderId, amount: amountMinor, currencyCode, locale,
        returnUrl: `${origin}/api/albaraka/3d/callback?newSignupVerificationId=${row.id}&token=${encodeURIComponent(token)}&donationId=${encodeURIComponent(donation.id)}&locale=${locale}`,
        card: { number: cardNo, expireDate, cvc2: cvv, holderName },
      },
      cfg
    );
    return NextResponse.json({ actionUrl: cfg.tdsUrl, fields }, { headers: { "Cache-Control": "no-store, private" } });
  } catch {
    return NextResponse.json({ error: "NEW_SIGNUP_VERIFICATION_UNAVAILABLE" }, { status: 503 });
  }
}
