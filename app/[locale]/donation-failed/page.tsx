"use client";

import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/routing";
import { Toaster, toast } from "react-hot-toast";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  HelpCircle,
  Landmark,
  Loader2,
  RefreshCw,
  ShieldCheck,
  WalletCards,
  Wifi,
} from "lucide-react";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import BankAccountsBlock from "../bank-transfer/_components/BankAccountsBlock";
import { restoreCheckoutAttempt } from "@/lib/minbar/cart";
import { miaPath, slugFor } from "@/lib/minbar/routes";
import { withDonationToken } from "@/lib/donations/access-token-link";
import { donationDetailsUrl, rememberGuestDonationAccess, resolveGuestDonationAccess } from "@/lib/donations/guest-access-client";
import {
  resolvePaymentError,
  type PaymentErrorKey,
  type ResolvedPaymentError,
} from "@/lib/donations/payment-error-catalog";

// User-provided donation form. It is independent of the original checkout attempt.
const CHARITY_GIVING_IFRAME_URL = "https://charitygiving.net/iframe/eyJpdiI6IkxubFNEQnNnbU50R2V4dG5TeHg0dVE9PSIsInZhbHVlIjoiVkkwYkdUcnpwRHFsczd4dkRLY0Z2QT09IiwibWFjIjoiYjI5NTU5ZGZmZjdhMjllNTgwMzk2NTlhNTdlYzY3MjQwYWNiMjM1MzFmNjMxYjA1NTBmZGI4MDIxYTM4ODRjMyIsInRhZyI6IiJ9";

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  TRY: "₺",
  SAR: "ر.س",
  AED: "د.إ",
};

interface DonationDetails {
  id: string;
  amount: number;
  totalAmount: number;
  currency: string;
  status: string;
  paidAt: string | null;
  provider?: string | null;
  paymentMethod?: string | null;
  providerProcReturnCode?: string | null;
  providerErrorMessage?: string | null;
  providerTxnResult?: string | null;
  subscriptionId?: string | null;
  items?: Array<{
    id: string;
    amount: number;
    campaign?: { title?: string };
  }>;
}

/** Icon picker per error key  visual cue that matches the explanation. */
const ERROR_ICONS: Record<PaymentErrorKey, typeof AlertCircle> = {
  insufficientFunds: WalletCards,
  cardDeclined: CreditCard,
  expiredCard: CreditCard,
  invalidCvc: ShieldCheck,
  incorrectNumber: CreditCard,
  lostOrStolen: AlertTriangle,
  doNotHonor: AlertCircle,
  limitExceeded: WalletCards,
  currencyNotSupported: AlertCircle,
  authenticationFailed: ShieldCheck,
  processingError: RefreshCw,
  networkError: Wifi,
  issuerUnavailable: Landmark,
  fraudSuspected: AlertTriangle,
  generic: HelpCircle,
};

export default function DonationFailedPage() {
  const t = useTranslations("DonationFailed");
  const tErrors = useTranslations("DonationFailed.errors");
  const locale = useLocale();
  const isRtl = locale === "ar";
  const router = useRouter();
  const searchParams = useSearchParams();
  const donationId = searchParams?.get("donationId") ?? "";
  const requestToken = searchParams?.get("t") ?? "";

  const [donation, setDonation] = useState<DonationDetails | null>(null);
  const [loading, setLoading] = useState(Boolean(donationId));
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    setDonation(null);
    setLoading(Boolean(donationId));
    if (!donationId) return;
    const url = donationDetailsUrl(donationId, requestToken);
    if (!url) { setLoading(false); return; }
    let cancelled = false;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await axios.get(url, { signal: controller.signal, timeout: 15_000 });
        if (cancelled) return;
        const details = res.data as DonationDetails;
        if (details.paidAt) {
          // An old failure link must never invite a second payment for a settled order.
          window.location.replace(withDonationToken(
            `${miaPath("donationSuccess", locale)}/${donationId}`,
            resolveGuestDonationAccess(donationId, requestToken),
          ));
          return;
        }
        setDonation(details);
      } catch {
        // Axios errors can contain the credential-bearing request URL.
        if (!cancelled) console.error("Could not load donation details");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; controller.abort(); };
  }, [donationId, requestToken, locale]);

  const resolved: ResolvedPaymentError = useMemo(
    () =>
      resolvePaymentError({
        providerProcReturnCode: donation?.providerProcReturnCode,
        providerErrorMessage: donation?.providerErrorMessage,
        providerTxnResult: donation?.providerTxnResult,
        provider: donation?.provider,
      }),
    [
      donation?.providerProcReturnCode,
      donation?.providerErrorMessage,
      donation?.providerTxnResult,
      donation?.provider,
    ]
  );

  const ErrorIcon = ERROR_ICONS[resolved.key];
  // Owner rule (2026-11-27): ordinary causes retry here first; the hosted alternative leads only
  // when the issuing bank itself refuses, and is otherwise folded at the bottom.
  // Same rule as paymentRetryRoute in lib/donations/payment-error-catalog.ts (a test keeps them equal).
  const ROOT_CAUSE_KEYS = ["fraudSuspected", "lostOrStolen", "currencyNotSupported"];
  const ROOT_CAUSE_CODES = ["03", "57", "58", "62", "82", "93", "5C", "9G"];
  const route: "sameCard" | "otherCard" | "alternate" = !donation ? "sameCard"
    : ROOT_CAUSE_KEYS.includes(resolved.key) || ROOT_CAUSE_CODES.includes(String(donation.providerProcReturnCode ?? "").trim()) ? "alternate"
    : resolved.retryableSameCard ? "sameCard" : "otherCard";
  const alternateSection = (
    <>
        {/* ───────────── Donate again: hosted card form ──────────────────── */}
        {/* A separate, hosted payment page that does not depend on the card
            rails that just failed  the first thing a donor sees, so trying
            again is one step, not a hunt through the advice below. */}
        <section
          id="donate-again"
          className="scroll-mt-6 rounded-2xl border-2 border-[#A5243D]/30 bg-white shadow-xl shadow-[#A5243D]/10 ring-4 ring-[#A5243D]/5 overflow-hidden"
        >
          <div className="bg-gradient-to-br from-[#A5243D] to-[#7D1830] px-5 py-4 sm:px-7 sm:py-5 text-white">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 border border-white/25 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider">
              <ShieldCheck className="w-3.5 h-3.5" />
              {t("alternate.badge")}
            </span>
            <h2 className="mt-2 text-xl sm:text-2xl font-extrabold leading-tight">{t("alternate.title")}</h2>
            <p className="mt-1 text-sm text-white/85 leading-relaxed">{t("alternate.description")}</p>
          </div>
          <iframe
            src={CHARITY_GIVING_IFRAME_URL}
            title={t("alternate.title")}
            allow="payment"
            className="block w-full border-0 bg-white"
            style={{ height: 760 }}
          />
        </section>
    </>
  );
  const isHard = resolved.severity === "hard";

  // Tips that are universal but order changes depending on retryability
  const fixTips: { key: string; label: string }[] = (() => {
    const allTips = [
      { key: "tipRetry", label: tErrors("commonTips.tipRetry") },
      { key: "tipCheckBalance", label: tErrors("commonTips.tipCheckBalance") },
      { key: "tipUseAnotherCard", label: tErrors("commonTips.tipUseAnotherCard") },
      { key: "tipContactBank", label: tErrors("commonTips.tipContactBank") },
      { key: "tipUseTransfer", label: tErrors("commonTips.tipUseTransfer") },
    ];
    if (isHard) {
      // Hard errors → push "use another card" / "use transfer" first.
      return [
        allTips[2], // another card
        allTips[3], // contact bank
        allTips[4], // bank transfer
        allTips[0], // retry
      ];
    }
    return allTips;
  })();

  // Pretty amount for the donation summary card
  const formattedAmount = donation
    ? `${CURRENCY_SYMBOLS[donation.currency] ?? donation.currency + " "}${donation.totalAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
    : null;

  const isMonthly = Boolean(donation?.subscriptionId);

  const handleRetry = async () => {
    if (!donation || retrying) return;
    if (donation.paidAt) {
      window.location.replace(withDonationToken(
        `${miaPath("donationSuccess", locale)}/${donation.id}`,
        resolveGuestDonationAccess(donation.id, requestToken),
      ));
      return;
    }
    setRetrying(true);

    // The primary checkout preserves the basket for every online method.
    if (restoreCheckoutAttempt(donation.id)) {
      window.location.assign(miaPath("checkout", locale));
      return;
    }

    /* The 3-D Secure card rails (PayFor, Albaraka) take the card on our own
       checkout, so a retry is the same basket back on that form. Checkout kept
       the basket aside under this order before the bank redirect; putting it
       back sends the donor straight to the card fields, in their own currency.
       No clone is created here: it could never be charged from this page, and
       every one used to be left behind as an abandoned order. */
    const cardRail = ["PAYFOR", "ALBARAKA", "STRIPE"].includes((donation.provider ?? "").toUpperCase());
    if (cardRail) {
      toast.success(t("retry.payforHint"));
      router.push(`/${slugFor("projects", locale)}`);
      return;
    }

    // Monthly subscriptions can't be cloned  send the donor back to the
    // campaign page where the regular dialog handles the subscribe flow.
    if (isMonthly) {
      // Fallback to /campaigns since we don't have the campaign id stored
      router.push(`/${slugFor("projects", locale)}`);
      return;
    }

    try {
      const res = await axios.post(`/api/donations/${donation.id}/retry`, {
        t: resolveGuestDonationAccess(donation.id, requestToken),
      });
      const newId = res.data?.id as string | undefined;
      if (!newId) throw new Error("retry returned no id");
      rememberGuestDonationAccess(newId, res.data?.accessToken);

      // Pick the next-step URL by provider. STRIPE → checkout session URL.
      // The 3D Secure rails (PAYFOR, ALBARAKA) start from a signed form that needs
      // card details, so there's nothing to redirect to  bounce those donors back
      // to the campaign dialog. Default to Stripe for everything else.
      const provider = (donation.provider ?? "STRIPE").toUpperCase();
      /* PayPal: a new PayPal order for the clone, built by the server from
         the stored amount, and straight back to PayPal. */
      if (provider === "PAYPAL" || res.data?.paymentMethod === "PAYPAL") {
        const order = await axios.post("/api/paypal/orders", {
          donationId: newId,
          locale,
          ...(res.data?.accessToken ? { t: res.data.accessToken } : {}),
        });
        const approveUrl = order.data?.approveUrl as string | undefined;
        if (!approveUrl) throw new Error("paypal returned no url");
        window.location.href = approveUrl;
        return;
      }
      // Stripe path  create a new Checkout Session and redirect.
      const checkout = await axios.post("/api/stripe/checkout", {
        donationId: newId,
        locale,
      });
      const url = checkout.data?.url as string | undefined;
      if (!url) throw new Error("stripe returned no url");
      window.location.href = url;
    } catch (error) {
      console.error("Could not prepare donation retry");
      /* The order has been cloned forward as far as it may go (see
         MAX_RETRIES_PER_CHAIN in app/api/donations/[id]/retry/route.ts). Tell the
         donor to start a fresh donation rather than leaving them on a generic
         failure they can only repeat. */
      const limitReached = axios.isAxiosError(error) && error.response?.data?.code === "RETRY_LIMIT_REACHED";
      toast.error(t(limitReached ? "retry.limitReached" : "retry.failed"));
      setRetrying(false);
    }
  };

  const Arrow = isRtl ? ArrowLeft : ArrowRight;

  return (
    <main className="min-h-screen bg-gray-50" dir={isRtl ? "rtl" : "ltr"}>
      <Toaster position="top-center" />

      {/* ───────────────────────────── Hero ───────────────────────────────── */}
      <section className="bg-gradient-to-br from-rose-600 via-rose-600 to-rose-700">
        <div className="max-w-3xl mx-auto px-4 py-12 sm:py-14 text-center">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-white/15 border border-white/30 mb-5 shadow-lg shadow-rose-900/20">
            <AlertCircle className="w-8 h-8 text-white" strokeWidth={2.25} />
          </div>
          <Badge className="bg-white/15 hover:bg-white/20 border-white/30 text-white/95 backdrop-blur-sm font-semibold uppercase tracking-wider text-[11px] mb-4">
            {t("badge")}
          </Badge>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-white leading-tight mb-3">
            {t("title")}
          </h1>
          <p className="text-white/85 text-sm sm:text-base max-w-xl mx-auto leading-relaxed">
            {t("description")}
          </p>
          <p className="mt-3 text-white/70 text-xs sm:text-sm">{t("reassurance")}</p>
          <a
            href={route === "alternate" ? "#donate-again" : "#retry-here"}
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-bold text-[#A5243D] shadow-lg shadow-rose-900/25 transition-transform hover:-translate-y-0.5"
          >
            <ShieldCheck className="w-4 h-4" />
            {route === "alternate" ? t("alternate.cta") : t("retry.title")}
          </a>
        </div>
      </section>

      <div className="max-w-3xl mx-auto px-4 py-8 sm:py-10 space-y-6 sm:space-y-8">
        {route === "alternate" ? alternateSection : null}

        {/* ───────────── Loading skeleton (waiting on donation fetch) ─────── */}
        {loading && (
          <Card className="p-6 flex items-center justify-center gap-3 text-gray-500">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="text-sm">{t("loading")}</span>
          </Card>
        )}

        {/* ───────────── Error explanation card ──────────────────────────── */}
        {!loading && (
          <Card
            className={`p-5 sm:p-7 border-2 ${
              isHard
                ? "border-rose-200 bg-rose-50/50"
                : "border-amber-200 bg-amber-50/50"
            }`}
          >
            <div className="flex items-start gap-4">
              <div
                className={`shrink-0 w-12 h-12 rounded-xl flex items-center justify-center ${
                  isHard ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-700"
                }`}
              >
                <ErrorIcon className="w-6 h-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p
                  className={`text-[11px] uppercase tracking-wider font-bold mb-1 ${
                    isHard ? "text-rose-700" : "text-amber-700"
                  }`}
                >
                  {isHard ? t("severityHard") : t("severitySoft")}
                </p>
                <h2 className="text-xl sm:text-2xl font-extrabold text-gray-900 leading-tight">
                  {tErrors(`${resolved.key}.title`)}
                </h2>
                <p className="text-sm sm:text-base text-gray-700 mt-2 leading-relaxed">
                  {tErrors(`${resolved.key}.reason`)}
                </p>
              </div>
            </div>

            {/* What to do  actionable steps */}
            <div className="mt-5 sm:mt-6 ps-0 sm:ps-16">
              <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wide mb-3 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                {t("howToFixTitle")}
              </h3>
              <p className="text-sm text-gray-700 leading-relaxed mb-3">
                {tErrors(`${resolved.key}.fix`)}
              </p>
              <ul className="space-y-2">
                {fixTips.map((tip, idx) => (
                  <li key={tip.key} className="flex items-start gap-2.5 text-sm text-gray-700">
                    <span
                      className={`shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold mt-0.5 ${
                        idx === 0
                          ? "bg-[#A5243D] text-white"
                          : "bg-gray-200 text-gray-600"
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <span className="leading-relaxed">{tip.label}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Raw provider message  hidden by default to avoid scaring donors */}
            {donation?.providerErrorMessage && (
              <details className="mt-5 sm:mt-6 ps-0 sm:ps-16 group">
                <summary className="text-xs font-medium text-gray-500 hover:text-gray-700 cursor-pointer select-none inline-flex items-center gap-1.5">
                  <HelpCircle className="w-3.5 h-3.5" />
                  {t("rawMessageToggle")}
                </summary>
                <div className="mt-2 p-3 rounded-lg bg-gray-100 border border-gray-200">
                  <p className="text-xs text-gray-700 font-mono leading-relaxed break-words">
                    {donation.providerErrorMessage}
                  </p>
                  {donation.providerProcReturnCode && (
                    <p className="mt-1.5 text-[11px] text-gray-500">
                      {t("rawCodeLabel")}:{" "}
                      <span className="font-mono">{donation.providerProcReturnCode}</span>
                    </p>
                  )}
                </div>
              </details>
            )}
          </Card>
        )}

        {/* ───────────── Donation summary + Retry ────────────────────────── */}
        {!loading && donation && (
          <Card id="retry-here" className="scroll-mt-6 p-5 sm:p-7 border-2 border-[#A5243D]/20 bg-gradient-to-br from-[#A5243D]/5 to-white">
            <div className="flex items-center gap-2 mb-3">
              <div className="w-9 h-9 rounded-lg bg-[#A5243D]/10 text-[#A5243D] flex items-center justify-center">
                <RefreshCw className="w-4.5 h-4.5" />
              </div>
              <h3 className="text-lg sm:text-xl font-bold text-gray-900">{t("retry.title")}</h3>
            </div>
            <p className="text-sm text-gray-600 leading-relaxed mb-5">{t("retry.description")}</p>

            {/* Mini donation receipt */}
            <div className="rounded-xl bg-white border border-gray-200 p-4 mb-5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                    {t("retry.amountLabel")}
                  </p>
                  <p className="text-2xl font-extrabold text-gray-900 mt-0.5">
                    {formattedAmount}
                    {isMonthly && (
                      <span className="text-sm font-medium text-gray-500 ms-1.5">
                        {t("retry.perMonth")}
                      </span>
                    )}
                  </p>
                </div>
                <Badge
                  variant="outline"
                  className="border-[#A5243D]/30 text-[#A5243D] bg-[#A5243D]/5"
                >
                  {isMonthly ? t("retry.monthly") : t("retry.oneTime")}
                </Badge>
              </div>
              {donation.items && donation.items.length > 0 && (
                <ul className="mt-3 pt-3 border-t border-gray-100 space-y-1">
                  {donation.items.slice(0, 4).map((it) => (
                    <li
                      key={it.id}
                      className="text-xs sm:text-sm text-gray-700 flex items-center gap-2 truncate"
                    >
                      <span className="w-1 h-1 rounded-full bg-gray-300 shrink-0" />
                      <span className="truncate">{it.campaign?.title ?? "—"}</span>
                    </li>
                  ))}
                  {donation.items.length > 4 && (
                    <li className="text-xs text-gray-500">
                      {t("retry.moreItems", { count: donation.items.length - 4 })}
                    </li>
                  )}
                </ul>
              )}
            </div>

            <Button
              onClick={handleRetry}
              disabled={retrying}
              size="lg"
              className="w-full sm:w-auto bg-[#A5243D] hover:bg-[#7D1830] text-white font-semibold gap-2 px-6"
            >
              {retrying ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              {isMonthly ? t("retry.ctaMonthly") : t("retry.cta")}
              <Arrow className="w-4 h-4" />
            </Button>
            <p className="text-xs text-gray-500 mt-2.5">{t("retry.securedBy")}</p>
          </Card>
        )}

        {/* Even without a donationId, give the user a path forward */}
        {!loading && !donation && (
          <Card className="p-5 sm:p-7 text-center border-2 border-[#A5243D]/20 bg-[#A5243D]/5">
            <h3 className="text-lg font-bold text-gray-900 mb-2">{t("noDonation.title")}</h3>
            <p className="text-sm text-gray-600 mb-5">{t("noDonation.description")}</p>
            <Link
              href={`/${slugFor("projects", locale)}`}
              className="inline-flex items-center gap-2 bg-[#A5243D] hover:bg-[#7D1830] text-white font-semibold text-sm px-5 py-2.5 rounded-full transition-colors"
            >
              {t("noDonation.cta")}
              <Arrow className="w-4 h-4" />
            </Link>
          </Card>
        )}
      </div>

      {route !== "alternate" ? (
        <div className="max-w-3xl mx-auto px-4 pb-8">
          <details className="rounded-2xl border border-gray-200 bg-white">
            <summary className="cursor-pointer select-none px-5 py-4 text-sm font-semibold text-gray-700">{t("alternate.title")}</summary>
            {alternateSection}
          </details>
        </div>
      ) : null}

      {/* ───────────────────────── Bank transfer fallback ──────────────── */}
      <div className="border-y border-amber-100 bg-amber-50">
        <div className="max-w-3xl mx-auto px-4 py-4 text-center">
          <p className="text-sm text-amber-800 font-medium flex items-center justify-center gap-2">
            <Landmark className="w-4 h-4" />
            {t("manualFallback")}
          </p>
        </div>
      </div>

      <BankAccountsBlock />
    </main>
  );
}
