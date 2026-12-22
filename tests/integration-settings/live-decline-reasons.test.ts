import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { resolvePaymentError, paymentRetryRoute } from "../../lib/donations/payment-error-catalog";

/**
 * Every distinct reason the banks actually sent on 21–22 December 2026, with
 * the money behind it, taken from the dashboard's own failed-donations export.
 *
 * Eight of these seventeen resolved to `generic` before, which is $3,466 of the
 * $7,988 refused over those two days. `generic` is `retryableSameCard: true`,
 * so each of them answered the donor with a vague line and an invitation to try
 * the same card again — including "Transaction not permitted to card", the
 * single largest reason at $2,520, which says that this card will not do this
 * however many times it is asked.
 *
 * This file is the evidence, not a sample: if a reason here starts resolving to
 * `generic` again, real donors are being told nothing useful again.
 */
const LIVE_DECLINES: Array<{ message: string; usd: number; key: string; route: string; note?: string }> = [
  { message: "Transaction not permitted to card", usd: 2520, key: "doNotHonor", route: "otherCard",
    note: "the English twin of Karta Izin Verilmeyen Islem" },
  { message: "Insufficient funds", usd: 2100, key: "insufficientFunds", route: "otherCard" },
  { message: "Para Çekme Limiti Asildi", usd: 800, key: "limitExceeded", route: "otherCard" },
  { message: "Onaylanmadi", usd: 644, key: "doNotHonor", route: "otherCard" },
  { message: "NOT_AUTHENTICATED", usd: 527, key: "authenticationFailed", route: "sameCard" },
  { message: "İşyeri/Terminal hatası", usd: 320, key: "processingError", route: "sameCard",
    note: "merchant/terminal error — our own side, and transient" },
  { message: "Geçersiz Islem", usd: 225, key: "doNotHonor", route: "otherCard" },
  { message: "Limit Yetersiz", usd: 210, key: "insufficientFunds", route: "otherCard" },
  { message: "Güvenlik Ihlali", usd: 200, key: "doNotHonor", route: "otherCard",
    note: "the issuer's security block, not our own guard" },
  { message: "Transaction not supported/blocked by issuer", usd: 130, key: "doNotHonor", route: "otherCard" },
  { message: "CVV2 Doğrulaması Başarısız", usd: 119, key: "invalidCvc", route: "sameCard" },
  { message: "3D User Enrollment Step Fail", usd: 50, key: "authenticationFailed", route: "sameCard" },
  { message: "Karta Izin Verilmeyen Islem", usd: 20, key: "doNotHonor", route: "otherCard" },
  { message: "Ecom Yetki Kapalı", usd: 20, key: "doNotHonor", route: "otherCard",
    note: "the card is not switched on for online purchases at all" },
  { message: "Fraud Şüphesi", usd: 1, key: "fraudSuspected", route: "alternate" },
  { message: "TRANSACTION_REJECTED", usd: 1, key: "doNotHonor", route: "otherCard" },
  { message: "Fraud/Güvenlik", usd: 1, key: "fraudSuspected", route: "alternate" },
];

test("every reason a bank actually sent gets a specific explanation, not the vague one", () => {
  const vague = LIVE_DECLINES.filter((row) => resolvePaymentError({ providerErrorMessage: row.message }).key === "generic");
  const lost = vague.reduce((sum, row) => sum + row.usd, 0);
  assert.deepEqual(vague.map((row) => row.message), [], `$${lost} of real declines would read as an unexplained failure`);
});

test("each one resolves to the reason the bank meant", () => {
  for (const row of LIVE_DECLINES) {
    const resolved = resolvePaymentError({ providerErrorMessage: row.message });
    assert.equal(resolved.key, row.key, `${row.message}${row.note ? ` (${row.note})` : ""}`);
  }
});

test("no donor is sent back to a card the issuer has refused outright", () => {
  /* This is the part that costs money. `generic` is retryable on the same
     card, so a donor whose card simply will not do this transaction was told
     to try it again. Ridouan Benmasaoud made five attempts in four minutes on
     21 December; the site never told him his bank had named a reason. */
  for (const row of LIVE_DECLINES) {
    assert.equal(paymentRetryRoute({ providerErrorMessage: row.message }), row.route, row.message);
  }
});

test("the issuer's refusals and the donor's own slips are told apart", () => {
  /* A mistyped CVV or an interrupted 3-D Secure step deserves "try again";
     a card the issuer bars does not. Getting this backwards either wastes the
     donor's attempts or sends away someone who would have succeeded. */
  const sameCard = LIVE_DECLINES.filter((row) => row.route === "sameCard").map((row) => row.message);
  assert.deepEqual(sameCard.sort(), [
    "3D User Enrollment Step Fail",
    "CVV2 Doğrulaması Başarısız",
    "NOT_AUTHENTICATED",
    "İşyeri/Terminal hatası",
  ].sort());
});

test("a reason nobody has catalogued still answers safely", () => {
  /* Banks invent wording. An unknown message must stay `generic` and stay
     retryable: refusing a donor outright on a message we cannot read would be
     worse than letting them try. */
  const resolved = resolvePaymentError({ providerErrorMessage: "Belirsiz bir hata oluştu 9999" });
  assert.equal(resolved.key, "generic");
  assert.equal(paymentRetryRoute({ providerErrorMessage: "Belirsiz bir hata oluştu 9999" }), "sameCard");
  assert.equal(resolvePaymentError({ providerErrorMessage: null }).key, "generic");
  assert.equal(resolvePaymentError({}).key, "generic");
});

test("every key the catalogue can return has donor-facing words behind it", () => {
  /* English is the fallback for all nineteen locales (i18n/locale-messages.ts),
     so a key missing there has no words at all in any language. */
  const messages = JSON.parse(fs.readFileSync("i18n/messages/en.json", "utf8")) as {
    DonationFailed?: { errors?: Record<string, unknown> };
  };
  const errors = messages.DonationFailed?.errors ?? {};
  const keys = new Set(LIVE_DECLINES.map((row) => row.key));
  keys.add("generic");
  for (const key of keys) assert.ok(errors[key], `DonationFailed.errors.${key} is missing from en.json`);
});
