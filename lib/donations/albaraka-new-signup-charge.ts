import { prisma } from "@/lib/prisma";
import { decryptCard } from "@/lib/card-crypto";
import { donationFieldEmpty, donationWhereAll } from "@/lib/donations/mongo-null";
import { failAlbarakaDonation, settleAlbarakaDonation } from "@/lib/donations/albaraka-settlement";
import { normalizeCurrencyCode } from "@/lib/exchange/convert";
import { convertAmountInCurrencyToTry, convertAmountInCurrencyToUsd, getUsdBaseRatesForServer } from "@/lib/exchange/rates-service";
import {
  albaraka2DConfig,
  albaraka2DOrderId,
  albarakaChargeCurrency,
  albarakaCurrencyCode,
  albarakaExpiryFromStored,
  albarakaInquireSale,
  albarakaMinorUnits,
  albarakaService,
  buildAlbaraka2DSale,
  isAlbarakaApproved,
  isAlbarakaConfigured,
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
 * This is the exact same kind of request `/api/albaraka/3d/initiate` already
 * sends for every other new recurring signup's first charge  a plain 2D
 * `/Sale` on `albaraka2DConfig()`'s terminal  just triggered from this
 * verification's callback instead of from the donor's checkout submit, and
 * necessarily without a CVC (the donor is not asked to re-type it after the
 * bank round-trip; PCI DSS 3.3.1 never lets one be stored, so none is
 * available here to resend). That mirrors how every later renewal already
 * charges this same stored card with no CVC  see
 * `lib/donations/albaraka-recurring.ts`, which this function never touches
 * and which keeps billing every following cycle exactly as it does today.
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
  const cfg = albaraka2DConfig();
  if (!isAlbarakaConfigured(cfg)) {
    await failAlbarakaDonation(donationId, "Albaraka is not configured on server");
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
  // this to "Processing" may send the Sale.
  const claim = await prisma.donation.updateMany({
    where: donationWhereAll(
      { id: donationId, status: { not: "FAILED" } },
      donationFieldEmpty("paidAt"),
      { OR: [{ providerTxnResult: { isSet: false } }, { providerTxnResult: null }, { providerTxnResult: { notIn: ["Processing", "Capturing3D", "Rejecting3D"] } }] }
    ),
    data: {
      provider: "ALBARAKA",
      providerOrderId: orderId,
      providerTxnType: "Sale",
      providerTxnResult: "Processing",
      providerRaw: {
        ...(typeof donation.providerRaw === "object" && donation.providerRaw ? (donation.providerRaw as object) : {}),
        albarakaRequest: {
          merchantNo: cfg.merchantNo, terminalNo: cfg.terminalNo, orderId, amount, currencyCode,
          transactionType: "Sale", mode: "2D", createdAt: new Date().toISOString(),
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
      buildAlbaraka2DSale({ orderId, amount, currencyCode, card: { number: cardNo, expireDate, cvc2: "", holderName: card.cardholderName || "" } }, cfg),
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
