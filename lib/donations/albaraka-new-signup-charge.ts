import { prisma } from "@/lib/prisma";
import { decryptCard } from "@/lib/card-crypto";
import { donationFieldEmpty, donationWhereAll } from "@/lib/donations/mongo-null";
import { failAlbarakaDonation, settleAlbarakaDonation } from "@/lib/donations/albaraka-settlement";
import { normalizeCurrencyCode } from "@/lib/exchange/convert";
import { convertAmountInCurrencyToTry, convertAmountInCurrencyToUsd, getUsdBaseRatesForServer } from "@/lib/exchange/rates-service";
import {
  albaraka2DOrderId,
  albarakaChargeCurrency,
  albarakaCurrencyCode,
  albarakaExpiryFromStored,
  albarakaInquireSale,
  albarakaMinorUnits,
  albarakaRecurringConfig,
  albarakaService,
  buildAlbarakaRecurringSale,
  isAlbarakaApproved,
  isAlbarakaRecurringEnabled,
  isAlbarakaTransportFailure,
  isStoredCardExpired,
  type AlbarakaCurrencyCode,
  type AlbarakaServiceResponse,
} from "@/lib/albaraka";

/**
 * Fires a brand-new recurring plan's FIRST instalment, once this test flow's
 * own 3DS authentication step (`completeSubscriptionCardVerification`, the
 * same function the proven card-swap flow uses) has already confirmed the
 * card at the bank.
 *
 * Unlike the checkout's own first charge (`/api/albaraka/3d/initiate`, which
 * has the donor's just-typed CVC in hand and sends a plain 2D `/Sale`), this
 * charge fires from a bank redirect with no CVC available to resend  PCI
 * DSS 3.3.1 never lets one be stored. A CVC-less plain sale is not this
 * bank's product for that case: the field table requires Cvc2 on a standard
 * sale, so sending `buildAlbaraka2DSale` with an empty one risks a decline
 * even after a successful 3DS authentication, and would not be tied to that
 * authentication's result either way. The body this stored, CVC-less card
 * actually belongs to is the recurring one: `buildAlbarakaRecurringSale`
 * (`IsRecurring: "Y"`) on `albarakaRecurringConfig()`'s terminal  the exact
 * same body and terminal `lib/donations/albaraka-recurring.ts` already uses,
 * successfully, for every later renewal of this same stored card. Using it
 * for the first instalment too means the whole plan, from its first charge
 * onward, is billed the one way this card is actually provisioned for.
 */
async function toTRY(amount: number, fromCurrency: string): Promise<number> {
  if (["TRY", "TL"].includes(fromCurrency.toUpperCase())) return amount;
  const rates = await getUsdBaseRatesForServer();
  return convertAmountInCurrencyToTry(amount, fromCurrency, rates);
}

async function toUSD(amount: number, fromCurrency: string): Promise<number> {
  if (["USD", "US"].includes(fromCurrency.toUpperCase())) return amount;
  const rates = await getUsdBaseRatesForServer();
  return convertAmountInCurrencyToUsd(amount, fromCurrency, rates);
}

/**
 * Same amount/currency resolution `/api/albaraka/3d/initiate` uses for its 2D
 * sale, shared here so the amount the donor authenticates for in the 3DS step
 * and the amount actually charged afterwards can never drift apart.
 */
export async function resolveAlbarakaChargeAmount(totalAmount: number, donationCurrency: string): Promise<{ amount: number; currencyCode: AlbarakaCurrencyCode }> {
  const normalized = donationCurrency ? normalizeCurrencyCode(donationCurrency) : "TRY";
  const policy = albarakaChargeCurrency();
  let chargeAmount: number;
  let currencyCode: AlbarakaCurrencyCode;
  if (policy === "USD") {
    chargeAmount = await toUSD(totalAmount, donationCurrency);
    currencyCode = "US";
  } else if (policy === "DONOR" && ["TRY", "TL", "USD", "US", "EUR", "EU"].includes(normalized)) {
    chargeAmount = totalAmount;
    currencyCode = albarakaCurrencyCode(normalized);
  } else {
    chargeAmount = await toTRY(totalAmount, donationCurrency);
    currencyCode = "TL";
  }
  return { amount: albarakaMinorUnits(chargeAmount), currencyCode };
}

export type NewSignupFirstChargeOutcome = "PAID" | "FAILED" | "PENDING";

export async function chargeFirstInstalmentAfterNewSignupVerification(
  donationId: string,
  cardId: string,
  donorId: string
): Promise<NewSignupFirstChargeOutcome> {
  const cfg = albarakaRecurringConfig();
  if (!isAlbarakaRecurringEnabled(cfg)) {
    await failAlbarakaDonation(donationId, "Albaraka recurring billing is not configured on server");
    return "FAILED";
  }

  const [donation, card] = await Promise.all([
    prisma.donation.findUnique({ where: { id: donationId } }),
    prisma.creditCard.findFirst({ where: { id: cardId, userId: donorId } }),
  ]);
  if (!donation || donation.paidAt != null || donation.status === "FAILED") return "FAILED";
  if (!card || isStoredCardExpired(card.expiryDate)) {
    await failAlbarakaDonation(donationId, "Verified card is unavailable or expired");
    return "FAILED";
  }

  const { amount, currencyCode } = await resolveAlbarakaChargeAmount(donation.totalAmount, donation.currency);
  if (amount <= 0) {
    await failAlbarakaDonation(donationId, "Invalid first-instalment amount");
    return "FAILED";
  }

  const orderId = albaraka2DOrderId();
  // Same claim-before-send idempotency as every other Albaraka Sale path:
  // the bank may redeliver the 3DS callback, and only the request that flips
  // this to "Processing" may send the Sale. "PendingConfirmation" (set below,
  // and by every other Albaraka Sale path  see `app/api/payfor/3dpay/initiate`
  // and `app/api/albaraka/3d/initiate`) must be excluded here too: it means a
  // prior attempt's Sale timed out and the bank's own outcome for that earlier
  // orderId is still unconfirmed. Without this, a callback redelivery after
  // that timeout would pass this claim again and fire a SECOND Sale under a
  // new orderId while the first one might still land  a real double charge.
  // `lib/donations/reconcile-unconfirmed.ts` already polls Processing/
  // PendingConfirmation Albaraka rows and is what actually resolves this one.
  const claim = await prisma.donation.updateMany({
    where: donationWhereAll(
      { id: donationId, status: { not: "FAILED" } },
      donationFieldEmpty("paidAt"),
      { OR: [{ providerTxnResult: { isSet: false } }, { providerTxnResult: null }, { providerTxnResult: { notIn: ["Processing", "Capturing3D", "Rejecting3D", "PendingConfirmation"] } }] }
    ),
    data: {
      provider: "ALBARAKA",
      providerOrderId: orderId,
      // Tagged "Sale", not "RecurringSale": every reader that classifies a
      // donation as a renewal keys off this field alone (receipts in
      // `lib/events/payment-receipt-policy.ts`, the dashboard's renewal
      // numbering in `lib/dashboard/subscription-payment-sequence.ts`, and
      // `lib/donations/renewal-evidence.ts`), and this is the plan's FIRST
      // instalment, not a renewal  the bank body sent below is CVC-less and
      // `IsRecurring: "Y"` because that is what this stored card's contract
      // requires, not because our own bookkeeping should call it a renewal.
      providerTxnType: "Sale",
      providerTxnResult: "Processing",
      providerRaw: {
        ...(typeof donation.providerRaw === "object" && donation.providerRaw ? (donation.providerRaw as object) : {}),
        // Kept under `albarakaRequest` (not `albarakaRecurring`) for the same
        // reason: `lib/donations/bank-operations-core.ts`'s `bankSale` reads
        // `albarakaRecurring` only for rows already tagged RecurringSale, and
        // refund/void/inquiry on this first instalment must keep working.
        // `terminalNo`/`merchantNo` here are `albarakaRecurringConfig()`'s,
        // which can differ from `albaraka2DConfig()`'s when a dedicated
        // `ALBARAKA_RECURRING_TERMINAL_NO` is set  recorded so
        // `lib/donations/reconcile-unconfirmed.ts` can resolve the terminal
        // this Sale actually went to instead of assuming the 2D one.
        albarakaRequest: {
          merchantNo: cfg.merchantNo, terminalNo: cfg.terminalNo, orderId, amount, currencyCode,
          transactionType: "Sale", mode: "2D", mailOrder: cfg.mailOrder === true ? "Y" : "N", recurring: "Y", createdAt: new Date().toISOString(),
        },
      },
    },
  });
  if (claim.count !== 1) {
    const current = await prisma.donation.findUnique({ where: { id: donationId }, select: { paidAt: true, status: true } });
    return current?.paidAt ? "PAID" : current?.status === "FAILED" ? "FAILED" : "PENDING";
  }

  let cardNo: string;
  try {
    cardNo = decryptCard(card.cardNumber).replace(/\D/g, "");
  } catch {
    await failAlbarakaDonation(donationId, "Verified card could not be read", {}, orderId);
    return "FAILED";
  }
  const expireDate = albarakaExpiryFromStored(card.expiryDate);

  let sale: AlbarakaServiceResponse | null = null;
  let transportError: unknown = null;
  try {
    sale = await albarakaService(
      "Sale",
      buildAlbarakaRecurringSale({ orderId, amount, currencyCode, card: { number: cardNo, expireDate, holderName: card.cardholderName || "" } }, cfg),
      { correlationId: orderId, config: cfg }
    );
  } catch (err) {
    transportError = err;
  }

  if (transportError || isAlbarakaTransportFailure(sale)) {
    const inquiry = await albarakaInquireSale(orderId, cfg);
    if (inquiry.state === "approved") {
      await settleAlbarakaDonation(
        donationId,
        { ServiceResponseData: { ResponseCode: "00", ResponseDescription: "Approved (recovered by status inquiry)" }, AuthCode: inquiry.authCode, ReferenceCode: null },
        { albarakaInquiry: inquiry.raw as unknown as Record<string, unknown> }
      );
      return "PAID";
    }
    await prisma.donation.updateMany({
      where: donationWhereAll({ id: donationId, providerOrderId: orderId }, donationFieldEmpty("paidAt")),
      data: { providerTxnResult: "PendingConfirmation", providerErrorMessage: "PAYMENT_CONFIRMATION_PENDING", reconciliationNextAt: new Date(Date.now() + 1_800_000) },
    });
    return "PENDING";
  }

  const approved = isAlbarakaApproved(sale);
  if (approved && sale) {
    await settleAlbarakaDonation(donationId, sale);
    return "PAID";
  }
  const responseCode = sale?.ServiceResponseData?.ResponseCode ?? "";
  const responseDescription = sale?.ServiceResponseData?.ResponseDescription ?? "";
  await failAlbarakaDonation(donationId, responseDescription || `Sale declined (${responseCode || "no response code"})`, { albarakaSale: sale as unknown as Record<string, unknown> }, orderId, responseCode);
  return "FAILED";
}
