/**
 * Friendly explanations for failed donations.
 *
 * We see two error shapes:
 *  - **PayFor** (Turkish bank gateway): a numeric `ProcReturnCode` (e.g. "05",
 *    "51", "12") plus the raw bank `ErrorMessage`. The codes follow ISO 8583
 *    response codes that Turkish banks commonly emit.
 *  - **Stripe**: usually a free-form `providerErrorMessage` like
 *    "Your card was declined" or "Your card has expired". Sometimes a
 *    `decline_code` string we mirror into providerErrorMessage.
 *
 * `resolvePaymentError` collapses both into a single `ResolvedPaymentError`
 * keyed by a stable `key` (e.g. `"insufficientFunds"`). The page then renders
 * `Profile.paymentErrors.<key>.{title,reason,fix}` translations  letting us
 * localize without re-running this matcher.
 *
 * IMPORTANT: the matcher must be conservative  when we can't classify the
 * error, fall back to `"generic"` (which has a friendly catch-all). NEVER
 * misclassify (e.g. "expired card" → "wrong CVV") because the wrong fix
 * advice is worse than no advice.
 */

export type PaymentErrorKey =
  | "insufficientFunds"
  | "cardDeclined"
  | "expiredCard"
  | "invalidCvc"
  | "incorrectNumber"
  | "lostOrStolen"
  | "doNotHonor"
  | "limitExceeded"
  | "currencyNotSupported"
  | "authenticationFailed"
  | "processingError"
  | "networkError"
  | "issuerUnavailable"
  | "fraudSuspected"
  | "generic";

export interface ResolvedPaymentError {
  /** Stable key  used to look up Profile.paymentErrors.<key>.* translations. */
  key: PaymentErrorKey;
  /** Severity drives the page accent color. "soft" = card-issue (likely to succeed on retry).
   *  "hard" = blocked by the bank (donor needs to act before retrying). */
  severity: "soft" | "hard";
  /** True when retrying with the SAME card is likely to succeed (e.g. transient
   *  network/processing issues). False means the donor should try a different
   *  card / payment method before retrying. */
  retryableSameCard: boolean;
}

/**
 * ISO 8583 / Turkish bank response code → our internal key.
 * Sources: standard ISO 8583 codes + common Türkiye İş Bankası / PayFor
 * mappings observed in production callbacks. Albaraka returns the same
 * ISO-8583 codes in ServiceResponseData.ResponseCode, which we store in the
 * same providerProcReturnCode column, so this map covers both gateways.
 */
const PAYFOR_CODE_MAP: Record<string, PaymentErrorKey> = {
  "00": "generic", // success  shouldn't land here, but keep mapping safe
  "01": "doNotHonor", // refer to card issuer
  "02": "doNotHonor",
  /* "Invalid merchant" / İşyeri-Terminal hatası. The same terminal settles other cards in
     the same currency, so in practice this is the issuer refusing this merchant for this
     card (often a cross-border block): a different card, not a retry, is the fix. */
  "03": "doNotHonor",
  "04": "lostOrStolen", // pick-up card
  "05": "cardDeclined", // do not honor
  "06": "processingError",
  "07": "lostOrStolen", // pick-up card, special condition
  "12": "processingError", // invalid transaction
  "13": "processingError", // invalid amount
  "14": "incorrectNumber", // invalid card number
  "15": "processingError", // no such issuer
  "30": "processingError", // format error
  "33": "expiredCard", // expired card, pickup
  "34": "fraudSuspected", // suspected fraud
  "36": "lostOrStolen",
  "37": "lostOrStolen",
  "38": "authenticationFailed", // allowable PIN tries exceeded
  "41": "lostOrStolen", // lost card
  "43": "lostOrStolen", // stolen card
  "51": "insufficientFunds", // insufficient funds
  "52": "doNotHonor", // no checking account
  "53": "doNotHonor", // no savings account
  "54": "expiredCard", // expired card
  "55": "authenticationFailed", // incorrect PIN
  "57": "doNotHonor", // transaction not permitted to cardholder
  "58": "doNotHonor", // transaction not permitted to terminal
  "59": "fraudSuspected", // suspected fraud
  "61": "limitExceeded", // exceeds withdrawal amount limit
  "62": "doNotHonor", // restricted card
  "63": "fraudSuspected", // security violation
  "65": "limitExceeded", // exceeds withdrawal frequency limit
  "75": "authenticationFailed", // allowable number of PIN tries exceeded
  "76": "processingError",
  "77": "processingError",
  "78": "doNotHonor",
  /* ISO allows "CVV failure", but Albaraka sends 82 as "Politika Gereği Reddedildi"
     (declined by policy). Telling the donor their CVV was wrong would be wrong advice. */
  "82": "doNotHonor",
  "83": "fraudSuspected", // Fraud/Güvenlik
  "84": "expiredCard",
  "85": "doNotHonor",
  "88": "issuerUnavailable",
  "89": "issuerUnavailable",
  "91": "issuerUnavailable", // issuer unavailable
  "92": "networkError", // financial institution cannot be found
  "93": "doNotHonor", // transaction cannot be completed - violation of law
  "94": "processingError", // duplicate transaction
  "96": "processingError", // system malfunction
  "B1": "authenticationFailed", // surcharge amount not permitted
  "1A": "authenticationFailed", // Ek Müşteri Doğrulaması Gerekli  issuer wants strong customer authentication
  "5C": "doNotHonor", // transaction not supported / blocked by issuer
  "9G": "doNotHonor", // cardholder blocked by the issuing bank
  /* PayFor MPI-stage codes, returned before the bank authorises anything. */
  V034: "authenticationFailed", // 3D User Enrollment Step Fail  card not enrolled in 3-D Secure
  V036: "processingError", // System Error
  "N7": "invalidCvc",
  "R0": "authenticationFailed",
  "R1": "authenticationFailed",
  "R3": "authenticationFailed",
};

/** Substring patterns matched (case-insensitive) against any free-text error message. */
const TEXT_PATTERNS: Array<{ pattern: RegExp; key: PaymentErrorKey }> = [
  // Turkish bank wording (PayFor ErrMsg, Albaraka ResponseMessage) when no code survived
  { pattern: /limit\s*yetersiz|yetersiz\s*bakiye|bakiye\s*yetersiz/i, key: "insufficientFunds" },
  { pattern: /para\s*[çc]ekme\s*limiti|limit\s*a[şs][ıi]ld[ıi]/i, key: "limitExceeded" },
  { pattern: /s[ıi]n[ıi]rl[ıi]\s*kart|politika\s*gere/i, key: "doNotHonor" },
  { pattern: /fraud|doland[ıi]r[ıi]c[ıi]l[ıi]k\s*[şs][üu]phesi/i, key: "fraudSuspected" },
  { pattern: /cvv2?\s*do[ğg]rulama/i, key: "invalidCvc" },
  // Seen on live declines with no numeric code (dashboard review, 2026-12-08): they all read "generic" before.
  { pattern: /not[_\s]*authenticated|hce\s*do[ğg]rulama|pin\s*deneme|g[üu]venli\s*olmayan\s*pin/i, key: "authenticationFailed" },
  { pattern: /kay[ıi]p\s*kart|[çc]al[ıi]nt[ıi]\s*kart/i, key: "lostOrStolen" },
  { pattern: /karta\s*[iı]zin\s*verilmeyen|onaylanmad[ıi]/i, key: "doNotHonor" },
  /*
   * From the live failures of 21–22 December 2026. Eight of the seventeen
   * distinct reasons the banks actually sent fell through to `generic`, which
   * is $3,466 of the $7,988 refused over those two days — and `generic` is
   * `retryableSameCard: true`, so every one of them told the donor to try the
   * same card again. The largest single reason, "Transaction not permitted to
   * card" at $2,520, says precisely that the card will not do this.
   *
   * Albaraka sends the English wording for several declines whose Turkish twin
   * was already matched above; the pair is kept together so both read alike.
   */
  // "Karta Izin Verilmeyen Islem" in English. The issuer bars this transaction
  // on this card, so another card is the only thing that can work.
  { pattern: /transaction\s*not\s*permitted\s*to\s*card|not\s*permitted\s*to\s*card/i, key: "doNotHonor" },
  { pattern: /transaction\s*not\s*supported|blocked\s*by\s*issuer|issuer\s*blocked/i, key: "doNotHonor" },
  { pattern: /transaction[_\s]*rejected/i, key: "doNotHonor" },
  { pattern: /ge[çc]ersiz\s*i[şs]lem/i, key: "doNotHonor" },
  // "Güvenlik İhlali" — the bank's own security block, not our fraud guard.
  { pattern: /g[üu]venlik\s*[iı]hlali/i, key: "doNotHonor" },
  // "Ecom Yetki Kapalı": the card is not switched on for online purchases at
  // all. Retrying is futile until the donor's bank enables it.
  { pattern: /ecom\s*yetki|e-?ticaret\s*yetki|online\s*transaction.*not\s*(allowed|enabled)/i, key: "doNotHonor" },
  // The 3-D Secure enrollment step itself, before the donor could authenticate.
  { pattern: /enrollment\s*step\s*fail|user\s*enrollment\s*fail/i, key: "authenticationFailed" },
  // "İşyeri/Terminal hatası" — merchant or terminal error. This one is OUR
  // side, and it is transient, so the same card is the right next try.
  { pattern: /i[şs]yeri\s*\/?\s*terminal|terminal\s*hatas[ıi]|merchant\s*(error|configuration)/i, key: "processingError" },
  // Stripe decline codes (and the prose Stripe shows for each)
  { pattern: /insufficient[_\s]*funds|insufficient[_\s]*balance|رصيد\s*غير\s*كاف/i, key: "insufficientFunds" },
  { pattern: /expired[_\s]*card|card[_\s]*expired|carte\s+expirée|بطاقة\s*منتهية/i, key: "expiredCard" },
  { pattern: /incorrect[_\s]*cvc|invalid[_\s]*cvc|cvc[_\s]*check[_\s]*failed|cvv\s*incorrect|رمز\s*التحقق/i, key: "invalidCvc" },
  { pattern: /incorrect[_\s]*number|invalid[_\s]*card[_\s]*number|invalid[_\s]*account[_\s]*number|wrong[_\s]*card[_\s]*number/i, key: "incorrectNumber" },
  { pattern: /lost[_\s]*card|stolen[_\s]*card|pickup|pick[_\s]*up[_\s]*card|بطاقة\s*مفقودة|بطاقة\s*مسروقة/i, key: "lostOrStolen" },
  { pattern: /do[_\s]*not[_\s]*honor|generic[_\s]*decline|transaction[_\s]*not[_\s]*allowed/i, key: "doNotHonor" },
  { pattern: /withdrawal[_\s]*count[_\s]*exceeded|amount[_\s]*limit[_\s]*exceeded|spending[_\s]*limit/i, key: "limitExceeded" },
  { pattern: /currency[_\s]*not[_\s]*supported|currency.*not[_\s]*allowed/i, key: "currencyNotSupported" },
  // 3-D Secure / SCA authentication failures
  { pattern: /authentication[_\s]*(required|failed|attempt)|3d[_\s_]?secure|sca[_\s]*failed|impossible.*authentifier/i, key: "authenticationFailed" },
  { pattern: /processing[_\s]*error|try[_\s]*again|temporary[_\s]*error/i, key: "processingError" },
  { pattern: /network[_\s]*error|connection[_\s]*(error|failed)|timeout/i, key: "networkError" },
  { pattern: /issuer[_\s]*not[_\s]*available|issuer[_\s]*unavailable|issuer[_\s]*declined/i, key: "issuerUnavailable" },
  { pattern: /fraudulent|fraud[_\s]*suspected|suspected[_\s]*fraud|stolen[_\s]*card/i, key: "fraudSuspected" },
  // Generic decline catch-all
  { pattern: /card[_\s]*declined|votre[_\s]*carte.*refusée|البطاقة\s*رفض|تم\s*رفض/i, key: "cardDeclined" },
];

const SEVERITY_AND_RETRY: Record<
  PaymentErrorKey,
  { severity: "soft" | "hard"; retryableSameCard: boolean }
> = {
  insufficientFunds: { severity: "hard", retryableSameCard: false },
  cardDeclined: { severity: "soft", retryableSameCard: false },
  expiredCard: { severity: "hard", retryableSameCard: false },
  invalidCvc: { severity: "soft", retryableSameCard: true },
  incorrectNumber: { severity: "soft", retryableSameCard: true },
  lostOrStolen: { severity: "hard", retryableSameCard: false },
  doNotHonor: { severity: "soft", retryableSameCard: false },
  limitExceeded: { severity: "hard", retryableSameCard: false },
  currencyNotSupported: { severity: "hard", retryableSameCard: false },
  authenticationFailed: { severity: "soft", retryableSameCard: true },
  processingError: { severity: "soft", retryableSameCard: true },
  networkError: { severity: "soft", retryableSameCard: true },
  issuerUnavailable: { severity: "soft", retryableSameCard: true },
  fraudSuspected: { severity: "hard", retryableSameCard: false },
  generic: { severity: "soft", retryableSameCard: true },
};

export interface DonationErrorInputs {
  providerProcReturnCode?: string | null;
  providerErrorMessage?: string | null;
  providerTxnResult?: string | null;
  provider?: string | null;
}

/**
 * Where a declined donor should go next (owner rule, 2026-11-27): try again HERE for ordinary
 * causes; the hosted alternative only when the issuing bank itself refuses this merchant or
 * card, so another try here would fail the same way.
 */
export type PaymentRetryRoute = "sameCard" | "otherCard" | "alternate";
const ROOT_CAUSE_KEYS = new Set<PaymentErrorKey>(["fraudSuspected", "lostOrStolen", "currencyNotSupported"]);
const ROOT_CAUSE_CODES = new Set(["03", "57", "58", "62", "82", "93", "5C", "9G"]);
export function paymentRetryRoute(input: DonationErrorInputs): PaymentRetryRoute {
  const code = (input.providerProcReturnCode ?? "").toString().trim();
  const resolved = resolvePaymentError(input);
  if (ROOT_CAUSE_KEYS.has(resolved.key) || ROOT_CAUSE_CODES.has(code)) return "alternate";
  return resolved.retryableSameCard ? "sameCard" : "otherCard";
}

export function resolvePaymentError(input: DonationErrorInputs): ResolvedPaymentError {
  // 1. Try the bank's numeric code first (PayFor / Albaraka)  most reliable signal.
  const rawCode = (input.providerProcReturnCode ?? "").toString().trim();
  if (rawCode && PAYFOR_CODE_MAP[rawCode]) {
    const key = PAYFOR_CODE_MAP[rawCode];
    return { key, ...SEVERITY_AND_RETRY[key] };
  }

  // 2. Fall back to free-text pattern matching across the error/result fields.
  const haystack = [
    input.providerErrorMessage,
    input.providerTxnResult,
  ]
    .filter(Boolean)
    .join(" | ");
  if (haystack) {
    for (const { pattern, key } of TEXT_PATTERNS) {
      if (pattern.test(haystack)) {
        return { key, ...SEVERITY_AND_RETRY[key] };
      }
    }
  }

  return { key: "generic", ...SEVERITY_AND_RETRY["generic"] };
}
