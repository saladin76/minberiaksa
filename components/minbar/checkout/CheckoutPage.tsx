"use client";
import { albarakaResultPath, navigatePaymentResult, needsPaymentResultCheck } from "@/lib/minbar/payment-handoff";
import PaymentResultWatcher from "./PaymentResultWatcher";
import { mixedCartNotice } from "@/lib/donations/mixed-cart-copy";
import { usePaymentRouting } from "@/hooks/usePaymentRouting";
import { PaymentCurrencyNotice } from "@/components/PaymentCurrencyNotice";
import { SavedCardPicker } from "./SavedCardPicker";
import { AlbarakaVerificationChoice } from "./AlbarakaVerificationChoice";
import type { AlbarakaCheckoutMode } from "@/lib/donations/albaraka-checkout-mode";

import { useQuietFloatingButtons } from "@/hooks/useQuietFloatingButtons";
import { digitsOnly } from "@/lib/minbar/numeric-input";
import { checkoutFieldIssue, type CheckoutField, type CheckoutFieldIssue } from "@/lib/minbar/checkout-validation";
import { isFutureExpiry } from "@/lib/minbar/card-validation";
import { recurringBillingPolicy } from "@/lib/donations/recurring-policy-copy";

/** Server refusal codes (`app/api/albaraka/3d/initiate`) → `validation` messages. */
const CARD_ERROR_KEYS: Record<string, string> = {
  CARD_REQUIRED: "required",
  INVALID_CARD_NUMBER: "invalidCardNumber",
  INVALID_CARD_EXPIRY: "invalidCardExpiry",
  INVALID_CARD_CVC: "invalidCardCvc",
  TOO_MANY_ATTEMPTS: "tooManyPaymentAttempts",
  /* Without this the donor is sent to /donation-failed with no explanation when
     the Turnstile check cannot pass — an ad blocker that blocks
     challenges.cloudflare.com, a widget error, an expired token. They need to
     know it is the robot check and that reloading usually fixes it. */
  TURNSTILE_FAILED: "turnstileFailed",
  /* The donation guard refused this one (lib/site-security/donation-guard.ts): too
     many unpaid card attempts from this device, e-mail, phone or IP. A freeze lifts
     itself in minutes; a block needs a person to release it. */
  DONATION_FROZEN: "donationFrozen",
  DONATION_BLOCKED: "donationBlocked",
  MIXED_DONATION_FREQUENCIES: "mixedDonationCadences",
};
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { Elements } from "@stripe/react-stripe-js";
import { getStripePromise } from "@/lib/stripe-client";
import { StripePaymentStep, type StripePaymentHandle } from "@/components/StripePaymentStep";
import { miaPath } from "@/lib/minbar/routes";
import { CheckoutSteps, type CheckoutStep } from "@/components/minbar/cart/CheckoutSteps";
import { useMinbarCart } from "@/hooks/useMinbarCart";
import { useMinbarMoney } from "@/hooks/useMinbarMoney";
import { useDonationAmount, useHealLegacyRows } from "@/hooks/useDonationAmount";
import type { MinbarCartItem } from "@/lib/minbar/cart";
import { formatIban, type MinbarBank } from "@/lib/minbar/banks";
import { TurnstileWidget, type TurnstileHandle } from "@/components/security/TurnstileWidget";
import {
  browserTimezone,
  chargeWithStripe,
  createDonation,
  initiateBankPayment,
  initiateNewRecurringSignup3DS,
  newSignup3dsTestEligible,
  OrderRejectedError,
  orderSchedule,
  orderType,
  startPayPalPayment,
  submitGatewayForm,
  UnpayableItemsError,
  type CheckoutMethod,
} from "@/lib/minbar/checkout";
import { firstChargeAfterCheckout, frequencyOfOrderType, scheduleRuleFor } from "@/lib/donations/recurring-schedule";
import { withDonationToken } from "@/lib/donations/access-token-link";
import { clearCart, holdCartForPayment, readTeamSupport, readTeamSupportLocal, readTeamSupportRecurring, rememberCheckoutAttempt, teamSupportIsRecurring } from "@/lib/minbar/cart";
import { fetchGlobalSettings } from "@/lib/global-settings-client";
import { useReferralCode } from "@/hooks/useReferralCode";
import { resolveGateway, type MainGateway } from "@/lib/payment-gateway";
import type { MinbarProject } from "@/lib/minbar/projects";
import type { MinbarCategoryTitle } from "@/lib/minbar/category-page";
import { CardPreview } from "./CardPreview";
import SearchablePhoneInput from "@/components/SearchablePhoneInput";

import { withLatn } from "@/lib/i18n/latn";
import { useTracking } from "@/components/TrackingPixels";
/**
 * Donor details and payment  ported from `Minbar/بيانات الدفع.dc.html`.
 *
 * Three payment paths: card, PayPal, and bank transfer.
 *
 * `[BACKEND-INTEGRATION]`, from the handoff and honoured here:
 *  - the cart is client-controlled and is never the basis for a charge. This
 *    form posts identifiers and the donor's details; the server re-resolves each
 *    project, recomputes the amount in its currency, and creates the order.
 *  - card details are not read or stored by this component beyond what the
 *    preview shows. The fields are the design's; wiring them to the gateway's
 *    hosted fields is the payment integration's job, and a real card number must
 *    never reach this origin.
 *  - PayPal: the order is created here as PENDING, the server creates a
 *    PayPal order from the stored amount (`/api/paypal/orders`) and the donor
 *    is redirected to PayPal. The server captures and verifies on return
 *    (`/api/paypal/return`); nothing is paid until that capture is COMPLETED.
 *    A recurring basket works the same way, and PayPal saves the wallet for
 *    the later instalments.
 *  - bank transfer creates the order and nothing to pay: the donor copies an
 *    IBAN, transfers outside the site, and uploads a receipt on the next page.
 *    A finance officer moves it to Confirmed (`DONATION_LOGIC_SPEC §3`), and
 *    only then is it counted or a certificate issued.
 *
 * `[AUTH-INTEGRATION]`: the Google and Facebook buttons sign the donor in and
 * pre-fill their name and email.
 */

type PaymentMethod = "card" | "paypal" | "bank";

export interface CheckoutPageProps {
  projects: MinbarProject[];
  /** Every published campaign's slugs in all languages → id (see `listProjectSlugAliases`). */
  projectAliases?: Record<string, string>;
  categories: MinbarCategoryTitle[];
  banks: readonly MinbarBank[];
  donor: { firstName: string; lastName: string; email: string; phone: string } | null;
  /** ISO 3166-1 alpha-2, lower case  the phone field's starting flag. */
  defaultCountry: string;
}

export default function CheckoutPage({ projects, projectAliases, categories, banks, donor, defaultCountry }: CheckoutPageProps) {
  useQuietFloatingButtons();
  const locale = useLocale();
  const t = useTranslations("cart");
  const tCommon = useTranslations("common");
  const tTeam = useTranslations("TeamSupport");
  const tCart = useTranslations("cart");
  const tValidation = useTranslations("validation");
  const tSystem = useTranslations("system");
  const tCert = useTranslations("certificates");
  const { lineTooSmall, minLabel, lineValue, inLocal } = useDonationAmount();
  const tGive = useTranslations("CardGive");
  const { items, hydrated, replace } = useMinbarCart();
  useHealLegacyRows(items, replace, hydrated);

  const [method, setMethod] = useState<PaymentMethod>("card");
  // 2026-12-13: one-time Albaraka donations now default to 3D Secure (owner
  // decision); the donor can still opt out to 2D via AlbarakaVerificationChoice.
  // Recurring plans are untouched  see albarakaSecurityMode below, still "2D".
  const [verificationMode, setVerificationMode] = useState<AlbarakaCheckoutMode>("3D");
  const [firstName, setFirstName] = useState(donor?.firstName ?? "");
  const [lastName, setLastName] = useState(donor?.lastName ?? "");
  const [email, setEmail] = useState(donor?.email ?? "");
  const [phone, setPhone] = useState(donor?.phone ?? "");
  const [bankId, setBankId] = useState(banks[0]?.id ?? "");
  const [copied, setCopied] = useState<string | null>(null);
  const tracking = useTracking();

  const [cardNumber, setCardNumber] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCvc, setCardCvc] = useState("");
  const [cardName, setCardName] = useState("");

  /* Stripe's own card fields, when Stripe is the rail. The card never touches
     this origin: the step confirms the intent in the browser, and the handle
     is what the submit calls. `stripeReady` gates the button the way the raw
     fields gate the bank rails. */
  const stripeRef = useRef<StripePaymentHandle>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [stripeReady, setStripeReady] = useState(false);
  const onStripeReady = useCallback((ready: boolean) => setStripeReady(ready), []);
  const tRecurring = useTranslations("Recurring");

  /* The "support the team" amount chosen in the basket. Read after mount:
     storage is not known to the server render. Zeroed when the admin has
     switched the step off, so the summary matches what will be charged. */
  const [teamSupport, setTeamSupport] = useState(0);
  const [teamSupportLocal, setTeamSupportLocal] = useState<ReturnType<typeof readTeamSupportLocal>>();
  const [teamSupportEnabled, setTeamSupportEnabled] = useState(true);
  const [teamRecurringChoice, setTeamRecurringChoice] = useState<boolean | null>(null);
  useEffect(() => {
    setTeamSupport(readTeamSupport());
    setTeamSupportLocal(readTeamSupportLocal());
    setTeamRecurringChoice(readTeamSupportRecurring());
  }, []);
  const teamRecurring = teamSupportIsRecurring(items, teamRecurringChoice);

  const router = useRouter();
  const { data: session } = useSession();
  /* Guest card checkout only: the server rejects a guest CARD order without a
     valid Turnstile token once TURNSTILE_SECRET_KEY is set. The token is
     single-use, so `turnstileRef.reset()` runs after every failed attempt. */
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileHandle | null>(null);
  const tCards = useTranslations("DonationDialog");
  const [savedCards, setSavedCards] = useState<Array<{ id: string; last4: string; cardType: string; expiryDate: string; cardholderName?: string | null; isDefault: boolean }>>([]);
  const [selectedCardId, setSelectedCardId] = useState("");
  const cardInputTouched = useRef(false);
  const money = useMinbarMoney();
  const currency = money.code || (money.currency === "DEFAULT" ? "USD" : money.currency) || "USD";
  /* Whoever sent this donor here, if a campaign link set the cookie. Read at
     submit time so the attribution is the one in force when they gave. */
  const readReferralCode = useReferralCode();
  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);
  const [activeBankPayment, setActiveBankPayment] = useState<{ id: string; token?: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<CheckoutFieldIssue | null>(null);
  const fieldProps = (field: CheckoutField) => ({
    id: `checkout-${field}`,
    "aria-invalid": invalidField?.field === field || undefined,
    "aria-describedby": invalidField?.field === field ? `checkout-${field}-error` : undefined,
  });
  const fieldFeedback = (field: CheckoutField) => invalidField?.field === field ? (
    <span id={`checkout-${field}-error`} role="alert" style={{ color: "var(--red)", fontSize: 12, fontWeight: 700 }}>
      {tValidation(invalidField.message)}
    </span>
  ) : null;

  /* Which rail this order runs on is the server's decision, not the browser's:
     it follows the currency and the admin switches. Fetched once so the card
     step knows whether the bank collects the card on its own page. */
  const [gatewayConfig, setGatewayConfig] = useState<{
    /* PayFor is never a *main* gateway an admin nominates  it is resolved per
       order, from the currency and the admin switch. */
    mainGateway: MainGateway;
    payforEnabled: boolean;
    payforSaudiRoutingEnabled: boolean;
    albarakaUseOOS: boolean;
    albarakaDefaultVerificationMode: AlbarakaCheckoutMode;
    albarakaConfigured: boolean;
    albarakaRecurringReady: boolean;
  } | null>(null);
  // Whether the donor has touched the one-time verification checkbox
  // themselves  once true, the admin-configured default fetched below must
  // not silently override their choice.
  const verificationModeDirty = useRef(false);

  useEffect(() => {
    let live = true;
    fetchGlobalSettings()
      .then((settings) => {
        if (!live || !settings) return;
        setTeamSupportEnabled(settings.teamSupportEnabled);
        // Older/mocked callers of fetchGlobalSettings() may not return this
        // field at all; never let a missing value collapse the donor's
        // one-time checkbox to an unset/falsy mode.
        const defaultMode: AlbarakaCheckoutMode = settings.albarakaDefaultVerificationMode === "2D" ? "2D" : "3D";
        setGatewayConfig({
          mainGateway: settings.mainGateway,
          payforEnabled: settings.payforEnabled,
          payforSaudiRoutingEnabled: settings.payforSaudiRoutingEnabled === true,
          albarakaUseOOS: settings.albarakaUseOOS,
          albarakaDefaultVerificationMode: defaultMode,
          albarakaConfigured: settings.albarakaConfigured,
          albarakaRecurringReady: settings.albarakaRecurringReady === true,
        });
        // The checkbox already rendered with the hardcoded "3D" fallback; once
        // the real admin-configured default arrives, apply it  but only if
        // the donor hasn't already picked something themselves.
        if (!verificationModeDirty.current) setVerificationMode(defaultMode);
      })
      .catch(() => {
        /* The order can still be created; the rail resolves to the default. */
      });
    return () => {
      live = false;
    };
  }, []);

  const titleBySlug = useMemo(() => new Map(projects.map((p) => [p.slug, p.title])), [projects]);
  const categoryTitleById = useMemo(() => new Map(categories.map((c) => [c.id, c.title])), [categories]);

  const resolveTitle = (item: MinbarCartItem): string => {
    if (item.projectId) {
      const fromCms = titleBySlug.get(item.projectId);
      if (fromCms) return fromCms;
    }
    if (item.categoryId) {
      const fromCms = categoryTitleById.get(item.categoryId);
      if (fromCms) return fromCms;
    }
    if (item.waqf) {
      const unit = item.waqf.unit === "meter" ? tCert("meterUnitTitle") : tCert("shareUnitTitle");
      return `${unit} × ${item.waqf.count}${item.waqf.donorName ? `  ${tCert("inNameOf")} ${item.waqf.donorName}` : ""}`;
    }
    if (item.titleKey) {
      if (t.has(item.titleKey)) return t(item.titleKey);
      if (tCommon.has(item.titleKey)) return tCommon(item.titleKey);
    }
    return item.title ?? "";
  };

  const teamSupportCharged = teamSupportEnabled && teamSupport > 0 ? teamSupport : 0;
  /* With the $1 floor on, a line under it cannot be paid for; the basket is
     where it is raised. */
  const belowMinimum = items.some(lineTooSmall);
  /* One type for the whole order  `ONE_TIME`, or the plan's cadence; the
     one-time rows are charged only on this first payment. The same function builds the order,
     so what is previewed here is what is sent. */
  const orderTypeForCart = orderType(items);
  const planFrequency = frequencyOfOrderType(orderTypeForCart);
  const albarakaSecurityMode = planFrequency ? "2D" : verificationMode || "2D";
  useEffect(() => { if (planFrequency) setMethod("card"); }, [planFrequency]);

  /* Test-only (owner account, see ALBARAKA_NEW_SUB_3DS_TEST_DONOR_EMAILS): a
     real bank 3DS authentication before a brand new recurring plan's first
     charge. This flag only decides whether the UI *attempts* that path; the
     server re-checks the same allowlist itself and is the actual gate, so a
     stale `true` here can never charge anyone it shouldn't. */
  const [newSignup3dsEligible, setNewSignup3dsEligible] = useState(false);
  useEffect(() => {
    let cancelled = false;
    if (session?.user?.id) {
      void newSignup3dsTestEligible().then(eligible => { if (!cancelled) setNewSignup3dsEligible(eligible); });
    } else {
      setNewSignup3dsEligible(false);
    }
    return () => { cancelled = true; };
  }, [session?.user?.id]);
  /* Only a single-cadence, pure recurring basket  never a mixed one-time +
     recurring cart, which this test path does not support. */
  const newSignup3dsCandidate = Boolean(planFrequency) && items.length > 0 && items.every(item => item.freqKey !== "once");

  /* When the plan will charge  shown before the donor confirms, computed
     the way the server computes it: the same rule from the donor's chosen
     day and time, in the browser's zone. Set in an effect: the date depends
     on "now", which the server render cannot share. */
  const schedule = orderSchedule(items);
  const scheduleKey = schedule ? `${schedule.dayOfMonth ?? ""}@${schedule.hour}:${schedule.minute}` : "";
  const [nextChargeText, setNextChargeText] = useState<string | null>(null);
  useEffect(() => {
    if (!planFrequency) {
      setNextChargeText(null);
      return;
    }
    const tz = browserTimezone();
    const now = new Date();
    const next = firstChargeAfterCheckout(scheduleRuleFor(planFrequency, now, tz, schedule ?? null), now, tz);
    try {
      setNextChargeText(new Intl.DateTimeFormat(withLatn(locale), { dateStyle: "full", timeStyle: "short", timeZone: tz }).format(next));
    } catch {
      setNextChargeText(next.toISOString().slice(0, 16).replace("T", " "));
    }
    // `schedule` is a fresh object each render; `scheduleKey` is its value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planFrequency, locale, scheduleKey]);

  /* The rail this basket will run on, resolved the same way the server resolves
     it, so the card step can render what that rail actually needs. Before the
     settings arrive this is Stripe, which collects the card on our page  the
     same thing the design shows, so nothing flickers. */
  const fallbackGateway = resolveGateway({
    mainGateway: gatewayConfig?.mainGateway ?? "STRIPE",
    payforEnabled: gatewayConfig?.payforEnabled ?? true,
    currency,
    donationType: orderTypeForCart,
  });
  const { gateway, acceptServerRoute } = usePaymentRouting({ enabled: gatewayConfig?.payforSaudiRoutingEnabled === true && orderTypeForCart === "ONE_TIME", currency, phone, fallback: fallbackGateway });
  const pricingReady = hydrated && (currency === "USD" || inLocal);
  const payableDisplayTotal = items.reduce((sum, item) => sum + lineValue(item), 0) + lineValue({ amount: teamSupportCharged, local: teamSupportCharged > 0 ? teamSupportLocal : undefined });


  /* Albaraka in Ortak Ödeme Sayfası mode collects the card on the bank's own
     page. Asking for it here too would make the donor type it twice, and the
     copy we'd send is discarded  so the card fields are replaced by a line
     saying where the card is entered.

     Not for a plan: the scheduler charges the card the donor authorised, so it
     has to pass through this origin to be stored. A recurring basket always
     collects the card here, whatever the OOS switch says. */
  const bankCollectsCard = gateway === "ALBARAKA" && gatewayConfig?.albarakaUseOOS === true && !planFrequency && verificationMode !== "2D";

  /* Albaraka signs everything with ALBARAKA_ENC_KEY. Without it the initiate
     route refuses, and the donor would only find out after an order had been
     created and failed. Hide the rail instead. */
  const recurringCardUnavailable = Boolean(planFrequency) && gateway === "ALBARAKA" && gatewayConfig !== null && !gatewayConfig.albarakaRecurringReady;
  const cardRailUnavailable =
    gateway === "ALBARAKA" && gatewayConfig !== null &&
    (!gatewayConfig.albarakaConfigured || (Boolean(planFrequency) && gatewayConfig.albarakaRecurringReady !== true));

  /* A card we never collect can't be validated, and the bank rails need one. */
  const needsOwnCardForm = !bankCollectsCard && !cardRailUnavailable;
  useEffect(() => {
    const abort = new AbortController();
    setSavedCards([]); setSelectedCardId(""); setCardCvc("");
    if (session?.user?.id && needsOwnCardForm && (gateway === "ALBARAKA" || gateway === "PAYFOR")) {
      void fetch("/api/credit-cards", { signal: abort.signal, cache: "no-store" }).then(async response => {
        if (!response.ok) return;
        const data = await response.json();
        if (!abort.signal.aborted) {
          const cards = (Array.isArray(data.cards) ? data.cards : []).filter((card: { last4?: string; expiryDate?: string }) => /^\d{4}$/.test(card.last4 ?? "") && isFutureExpiry(card.expiryDate ?? ""));
          setSavedCards(cards);
          if (!cardInputTouched.current) setSelectedCardId((cards.find((card: { isDefault?: boolean }) => card.isDefault) ?? cards[0])?.id ?? "");
        }
      }).catch(() => {});
    }
    return () => abort.abort();
  }, [session?.user?.id, gateway, needsOwnCardForm]);
  const requiresVerificationChoice = method === "card" && gateway === "ALBARAKA" && !planFrequency;
  // Resets the one-time checkbox to the admin-configured default (dashboard →
  // General → Payment gateways; "3D" until that setting has loaded) whenever
  // the frequency selection changes, e.g. switching back from a recurring
  // plan to a one-time donation. Also clears the dirty flag, so the fetched
  // setting (if it arrives after this reset) is allowed to apply again.
  useEffect(() => {
    verificationModeDirty.current = false;
    setVerificationMode(gatewayConfig?.albarakaDefaultVerificationMode ?? "3D");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planFrequency]);
  const selectedBank = banks.find((b) => b.id === bankId) ?? banks[0];

  /* A transfer is one act by the donor; nothing can be charged again next
     month. A recurring basket therefore has no bank option, and if the donor
     had it selected before the basket changed, the choice falls back to card. */
  const bankAvailable = orderTypeForCart === "ONE_TIME" && banks.length > 0;
  useEffect(() => {
    if (method === "bank" && !bankAvailable && hydrated) setMethod("card");
  }, [method, bankAvailable, hydrated]);

  /* Which IBAN the donor will send to. Defaults to the one in the currency
     they are browsing in, since that is the amount they were quoted. */
  const [bankCurrency, setBankCurrency] = useState<string | null>(null);
  const bankCurrencies = selectedBank?.currencies ?? [];
  const chosenBankCurrency =
    bankCurrencies.find((c) => c.code === bankCurrency)?.code ??
    bankCurrencies.find((c) => c.code === currency)?.code ??
    bankCurrencies[0]?.code ??
    null;

  const copy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1800);
    } catch {
      // Clipboard access can be denied; the value is on screen and selectable.
    }
  };

  /**
   * Create the donation, then hand the donor to whichever rail the server's
   * settings select.
   *
   * Bank transfer is the exception and creates nothing to pay: the donor copies
   * an IBAN, transfers outside the site and uploads a receipt, and a finance
   * officer confirms it (`DONATION_LOGIC_SPEC §3`). The order is still recorded
   * so there is something for them to match the money against, and the donor
   * lands on the "awaiting confirmation" screen rather than on success.
   */
  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitLock.current || submitting || !items.length) return;
    if (!pricingReady) { setError(tSystem("processing")); return; }
    if (belowMinimum) {
      setError(tGive("belowMinCheckout", { amount: minLabel }));
      return;
    }

    const signedIn = Boolean(session?.user);
    const issue = checkoutFieldIssue({
      firstName, email, phone, requireName: !signedIn,
      requireCard: method === "card" && needsOwnCardForm && gateway !== "STRIPE",
      cardNumber, cardExpiry, cardCvc,
      savedCard: Boolean(selectedCardId),
    });
    if (issue) {
      setInvalidField(issue);
      const label = issue.field === "cardCvc" ? "CVC" : t(issue.field);
      setError(`${label}: ${tValidation(issue.message)}`);
      const input = document.getElementById(`checkout-${issue.field}`);
      input?.focus();
      input?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setInvalidField(null);
    if (requiresVerificationChoice && !verificationMode) {
      setError(t("verificationRequired"));
      const choice = document.getElementById("albaraka-2d");
      choice?.focus();
      choice?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    /* Guard the card rail before an order exists. Creating a donation we then
       can't charge leaves a FAILED row behind for no reason. */
    if (method === "card") {
      if (cardRailUnavailable) {
        setError(recurringCardUnavailable ? t("recurringCardUnavailable") : t("cardUnavailable"));
        return;
      }
      if (gateway === "STRIPE") {
        if (!stripeReady || !stripeRef.current) {
          setError(tRecurring("stripeNotReady"));
          return;
        }
      }
    }

    submitLock.current = true;
    setSubmitting(true);
    setError(null);

    const methodForServer: CheckoutMethod =
      method === "bank" ? "BANK_TRANSFER" : method === "paypal" ? "PAYPAL" : "CARD";
    const firstItem = items[0];
    /* Synced once, right before the submit events fire  not on every
       keystroke (as an earlier version of this did, which also leaked a
       bare "+90" dial code as a "phone" and spammed half-typed emails to
       every intervening pixel/GA4 event). A bare dial code is the empty
       field, the same check the phone-save block above already uses. */
    const trimmedEmail = email.trim();
    const validPhone = phone.replace(/\D/g, "").length >= 7 ? phone.trim() : undefined;
    if (trimmedEmail || validPhone || firstName.trim() || lastName.trim()) {
      tracking?.setUserData({
        email: trimmedEmail || undefined,
        phone: validPhone,
        first_name: firstName.trim() || undefined,
        last_name: lastName.trim() || undefined,
      });
    }
    tracking?.trackPaymentSubmit({
      value: payableDisplayTotal,
      currency,
      causeId: firstItem?.projectId ?? firstItem?.categoryId,
      causeName: firstItem ? resolveTitle(firstItem) : undefined,
      donationType: planFrequency ? "MONTHLY" : "ONE_TIME",
      gateway: gateway.toLowerCase(),
    });

    /* A signed-in donor's number goes on their account, so the next checkout
       starts with it filled in. Best effort: the order does not wait on it. */
    // A bare dial code ("+90") is the empty field, not a number to save.
    if (signedIn && phone.replace(/\D/g, "").length >= 7 && phone.trim() !== donor?.phone) {
      void fetch("/api/users/me/phone", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: phone.trim() }) }).catch(() => undefined);
    }

    let cardToUse = selectedCardId;
    let bankResult: string | null = null;
    try {
      if (method === "card" && needsOwnCardForm && gateway !== "STRIPE" && !cardToUse && signedIn) {
        try {
          const saved = await fetch("/api/credit-cards", { method: "POST", signal: AbortSignal.timeout(5000), headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cardNumber: cardNumber.replace(/\D/g, ""), expiryDate: cardExpiry, cvc: cardCvc, cardholderName: cardName }) });
          const result = await saved.json().catch(() => null);
          if (saved.ok && result?.card?.id) cardToUse = result.card.id;
        } catch { /* A temporary wallet failure must not prevent a new-card payment. */ }
      }
      const donation = await createDonation({
        items,
        projects,
        projectAliases,
        currency,
        routingPhone: phone, expectedGateway: method === "card" ? gateway : undefined,
        locale,
        method: methodForServer,
        expectedTotal: payableDisplayTotal,
        teamSupport: teamSupportCharged,
        teamSupportLocal: teamSupportCharged > 0 ? teamSupportLocal : undefined,
        teamSupportRecurring: teamRecurring,
        referralCode: readReferralCode(),
        ...(method === "card" && !signedIn ? { turnstileToken } : {}),
        bank:
          method === "bank" && selectedBank
            ? { slug: selectedBank.id, currency: chosenBankCurrency ?? currency }
            : null,
        /* Sent for a signed-in donor too: the server uses it to fill the gaps
           in their own profile (an imported account often lacks a phone). */
        guest: { firstName: firstName.trim(), lastName: lastName.trim(), email: email.trim(), phone: phone.trim() },
      });
      if (method !== "bank") rememberCheckoutAttempt(donation.id);

      if (method === "bank") {
        /* Nothing is charged. The basket is cleared because the order exists,
           and the donor goes to the page where they upload the receipt and
           follow the finance review. Guests are let in by the token. */
        clearCart();
        const pending = miaPath("paymentPending", locale, donation.id);
        router.push(donation.bankTransferToken ? `${pending}?t=${donation.bankTransferToken}` : pending);
        return;
      }

      if (method === "paypal") {
        /* The server builds the PayPal order from the donation row and hands
           back PayPal's approval page. The basket is cleared first, as for
           the bank rails: the order exists, and a donor coming back from
           PayPal must not find it ready to be paid again. */
        const approveUrl = await startPayPalPayment(donation.id, locale, donation.accessToken);
        holdCartForPayment(donation.id, donation.accessToken);
        window.location.assign(approveUrl);
        return;
      }

      if (gateway === "STRIPE") {
        /* The route returns the secret; the browser confirms it with the card
           it collected, so the number never reaches this origin. Until this
           step existed the intent was created and never confirmed: nothing
           was charged, and the donor was sent to "success" regardless. */
        const charge = await chargeWithStripe(donation.id, locale);
        const handle = stripeRef.current;
        if (!handle) throw new Error("stripe-not-ready");
        const result = await handle.confirmPayment(charge.clientSecret);
        if (result.error) {
          setError(result.error.message ?? tSystem("techErrorLead"));
          // This returns before the outer catch, so payment_failed must be
          // fired here explicitly  otherwise a declined Stripe card sends
          // payment_submit with no matching payment_failed for the funnel.
          tracking?.trackPaymentFailed({
            value: payableDisplayTotal,
            currency,
            causeId: firstItem?.projectId ?? firstItem?.categoryId,
            gateway: gateway.toLowerCase(),
            reason: result.error.message ?? "stripe-declined",
            donationId: donation.id,
          });
          submitLock.current = false;
          setSubmitting(false);
          return;
        }
        clearCart();
        router.push(withDonationToken(`${miaPath("donationSuccess", locale)}/${donation.id}`, donation.accessToken));
        return;
      }

      /* A bank rail. Albaraka signs the card into its request MAC, so its card
         values go to the server; PayFor leaves them out of the hash, so the
         browser appends them and the number never reaches this origin. */
      const [expiryMonth = "", expiryYear = ""] = cardExpiry.split("/");
      /* In OOS mode the card fields go to the bank empty and its hosted page
         fills them; sending anything here would sign values the donor never
         confirmed. */
      const sendCardToServer = gateway === "ALBARAKA" && !bankCollectsCard;

      if (gateway === "ALBARAKA") {
        bankResult = albarakaResultPath(donation.id, locale, donation.accessToken);
        setActiveBankPayment({ id: donation.id, token: donation.accessToken });
      }
      /* Test-only, owner-account-gated path: a brand new recurring plan's
         first card gets a real bank 3DS authentication before its first
         charge (see ALBARAKA_NEW_SUB_3DS_TEST_DONOR_EMAILS). Everyone else,
         and anything that is not a pure new recurring signup, takes the
         normal `initiateBankPayment` path below, completely unchanged. The
         server re-checks eligibility itself regardless of this flag. */
      const useNewSignup3dsTest = gateway === "ALBARAKA" && newSignup3dsCandidate && newSignup3dsEligible && Boolean(donation.subscriptionId);
      const form = useNewSignup3dsTest
        ? await initiateNewRecurringSignup3DS(
            donation.id,
            donation.subscriptionId as string,
            locale,
            // The bank's 3DS form always needs the CVC, saved card or not  it
            // is never stored, so the donor retypes it for this verification
            // the same way the proven card-swap flow already asks for it.
            { number: cardToUse ? "" : cardNumber.replace(/\D/g, ""), expiry: cardToUse ? "" : cardExpiry, cvv: cardCvc, holder: cardToUse ? "" : cardName },
            cardToUse || undefined,
          )
        : await initiateBankPayment(
        donation.id,
        locale,
        gateway,
        sendCardToServer
          ? {
              number: cardToUse ? "" : cardNumber.replace(/\D/g, ""),
              expiry: cardToUse ? "" : cardExpiry,
              cvv: cardCvc,
              holder: cardToUse ? "" : cardName,
            }
          : undefined,
        gateway === "ALBARAKA" ? albarakaSecurityMode : undefined,
        cardToUse || undefined,
        cardToUse ? savedCards.find(card => card.id === cardToUse)?.last4 : cardNumber.replace(/\D/g, "").slice(-4),
      );

      const browserFields: Record<string, string> =
        gateway === "PAYFOR" && !cardToUse
          ? {
              Pan: cardNumber.replace(/\D/g, ""),
              Expiry: `${expiryMonth}${expiryYear}`,
              Cvv2: cardCvc,
              CardHolderName: cardName,
            }
          : gateway === "PAYFOR" ? { Cvv2: cardCvc } : {};

      /* The basket is held under this order, not emptied: a donor who comes back
         from the bank page, or is declined, still finds it. CartPendingCheck
         empties it once the server says this order is paid, so it is never paid twice. */
      navigatePaymentResult(form.actionUrl, () => holdCartForPayment(donation.id, donation.accessToken), () => submitGatewayForm(form, browserFields));
    } catch (cause) {
      // A lost response, a server error after capture, or a handoff problem is
      // not a decline. Read this SAME order instead of allowing a new checkout.
      if (bankResult && needsPaymentResultCheck(cause instanceof OrderRejectedError ? cause.status : undefined, cause instanceof OrderRejectedError ? cause.code : undefined)) {
        const held = new URL(bankResult, window.location.origin).searchParams;
        navigatePaymentResult(bankResult, () => holdCartForPayment(held.get("donationId") ?? "", held.get("t")), url => window.location.assign(url));
        return;
      }
      console.error("[checkout] payment could not complete");
      /* Say what actually went wrong. Every failure used to read "we are
         fixing the problem", which hid both a basket the order cannot carry
         and the server's own reason for refusing it. */
      const knownCode = cause instanceof OrderRejectedError ? CARD_ERROR_KEYS[cause.code ?? ""] : undefined;
      if (cause instanceof OrderRejectedError && cause.code === "PAYMENT_ROUTING_CHANGED") {
        acceptServerRoute(cause.gateway);
        setError(tCards("paymentRoutingChanged"));
      } else if (cause instanceof UnpayableItemsError) {
        setError(t("itemsUnavailable", { items: cause.items.map(resolveTitle).join("، ") }));
      } else if (cause instanceof OrderRejectedError && cause.code === "RECURRING_UNAVAILABLE") {
        setError(t("recurringCardUnavailable"));
      } else if (knownCode) {
        // The server's reason, in the donor's language rather than its English text.
        setError(tValidation(knownCode));
      } else if (cause instanceof OrderRejectedError && cause.status >= 400 && cause.status < 500 && cause.message !== "order-failed" && cause.message !== "gateway-failed") {
        setError(cause.message);
      } else {
        setError(tSystem("techErrorLead"));
      }
      tracking?.trackPaymentFailed({
        value: payableDisplayTotal,
        currency,
        causeId: firstItem?.projectId ?? firstItem?.categoryId,
        gateway: gateway.toLowerCase(),
        reason: cause instanceof Error ? cause.message : "unknown",
      });
      setActiveBankPayment(null);
      submitLock.current = false;
      setSubmitting(false);
    } finally {
      /* The Turnstile token this attempt carried is spent the moment the server
         verifies it, whatever happens next: a changed payment route, a declined
         Stripe card (which returns before the catch), any refusal. Cloudflare
         answers a replay with `timeout-or-duplicate`, so every path that leaves
         the donor on this page needs a fresh token — hence `finally` rather
         than the catch. On the paths that navigate away this is a no-op. */
      turnstileRef.current?.reset();
    }
  };

  /* Confirmation is the page after paying, so stepping to it submits the form
     exactly as the pay button does. It is offered only once nothing the
     submit handler checks would stop it. */
  const detailsComplete = checkoutFieldIssue({
    firstName, email, phone, requireName: !session?.user, requireCard: false,
    cardNumber, cardExpiry, cardCvc,
  }) === null;
  const paymentComplete = method !== "card" || (!cardRailUnavailable &&
    (gateway === "STRIPE" ? stripeReady : checkoutFieldIssue({
      firstName, email, phone, requireName: !session?.user, requireCard: needsOwnCardForm,
      cardNumber, cardExpiry, cardCvc,
      savedCard: Boolean(selectedCardId),
    }) === null));
  const canConfirm = hydrated && pricingReady && items.length > 0 && !belowMinimum && !submitting && detailsComplete && paymentComplete && (!requiresVerificationChoice || Boolean(verificationMode));
  const steps: CheckoutStep[] = [
    { n: 1, label: t("stepCart"), href: miaPath("cart", locale), current: false, enabled: true },
    { n: 2, label: t("stepDetails"), current: true, enabled: true },
    { n: 3, label: t("stepConfirm"), current: false, enabled: canConfirm, onSelect: () => formRef.current?.requestSubmit() },
  ];

  const methods: ReadonlyArray<{ id: PaymentMethod; label: string; short: string; icon: React.ReactElement }> = [
    {
      id: "card",
      label: t("creditCard"),
      short: t("creditCardShort"),
      icon: (
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="5.5" width="18" height="13" rx="2" />
          <path d="M3 9.5h18" />
        </svg>
      ),
    },
    {
      id: "paypal",
      // A brand name  Latin in every language.
      label: "PayPal",
      short: "PayPal",
      icon: (
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 20 8 4h6.5a3.5 3.5 0 0 1 0 7H9" />
          <path d="M8.5 15h4.8a3.5 3.5 0 0 0 0-7" />
        </svg>
      ),
    },
    {
      id: "bank",
      label: t("bankTransfer"),
      short: t("bankTransferShort"),
      icon: (
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 21h18M5 21V10M10 21V10M14 21V10M19 21V10M12 3 21 8H3Z" />
        </svg>
      ),
    },
  ];

  const fieldStyle: CSSProperties = {
    height: 48,
    border: "1.5px solid var(--border)",
    borderRadius: 10,
    padding: "0 14px",
    fontSize: 15,
    fontWeight: 700,
    color: "var(--deep)",
    background: "var(--ivory)",
    fontFamily: "inherit",
    transition: "border-color .18s ease, background .18s ease",
    width: "100%",
    boxSizing: "border-box",
  };

  const cardFieldStyle: CSSProperties = { ...fieldStyle, height: 46, background: "#fff", border: "1px solid var(--border)", fontSize: 14 };

  return (
    <div style={{ position: "relative" }}>
      <section style={{ padding: "0 0 18px", paddingTop: 44 }}>
        <CheckoutSteps id="pay-steps" steps={steps} />
      </section>

      <section style={{ padding: "0 0 64px" }}>
        <div id="pay-grid" style={{ maxWidth: 880, margin: "0 auto", padding: "0 24px", display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 0, alignItems: "start" }}>
          <form ref={formRef} className="pay-form" style={{ display: "grid", gap: 22 }} onSubmit={onSubmit} onChange={() => { setInvalidField(null); setError(null); }} noValidate>
            {/* ── Donor details ──────────────────────────────────────────── */}
            <div className="pay-card" style={cardBox}>
              <h2 style={headingStyle}>
                <span aria-hidden="true" style={headingIcon}>
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="8" r="3.6" />
                    <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
                  </svg>
                </span>
                {t("donorDetails")}
              </h2>

              {!donor ? (
                <>
                  {/* One column while the Facebook button below is commented out; back to
                      "repeat(2,minmax(0,1fr))" when it returns. */}
                  <div id="pay-social" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 10 }}>
                    <button type="button" onClick={() => signIn("google")} className="pay-social-btn" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 9, height: 48, border: "1.5px solid var(--border)", borderRadius: 10, background: "#fff", fontFamily: "inherit", fontSize: 14, fontWeight: 800, color: "var(--deep)", cursor: "pointer", transition: "border-color .18s ease, box-shadow .18s ease, transform .18s ease" }}>
                      <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
                        <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.66-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.09 3.57-5.17 3.57-8.81Z" />
                        <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.14-4.06 1.14-3.12 0-5.77-2.11-6.71-4.95H1.28v3.1A12 12 0 0 0 12 24Z" />
                        <path fill="#FBBC05" d="M5.29 14.28a7.2 7.2 0 0 1 0-4.56v-3.1H1.28a12 12 0 0 0 0 10.76l4.01-3.1Z" />
                        <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.6 4.58 1.79l3.44-3.44A11.98 11.98 0 0 0 1.28 6.62l4.01 3.1C6.23 6.88 8.88 4.77 12 4.77Z" />
                      </svg>
                      Google
                    </button>
                    {/* Facebook sign-in is disabled for now.
                    <button type="button" onClick={() => signIn("facebook")} className="pay-social-btn pay-social-btn--fb" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 9, height: 48, border: 0, borderRadius: 10, background: "#1877F2", fontFamily: "inherit", fontSize: 14, fontWeight: 800, color: "#fff", cursor: "pointer", transition: "filter .18s ease, box-shadow .18s ease, transform .18s ease" }}>
                      <svg viewBox="0 0 24 24" width="19" height="19" fill="#fff" aria-hidden="true">
                        <path d="M13.5 21v-7.6h2.6l.4-3h-3v-1.9c0-.87.24-1.46 1.5-1.46h1.6V4.3c-.28-.04-1.23-.12-2.34-.12-2.32 0-3.9 1.4-3.9 4V10.4H7.4v3h2.9V21h3.2Z" />
                      </svg>
                      Facebook
                    </button>
                    */}
                  </div>
                  <span style={{ textAlign: "center", fontSize: 12, fontWeight: 700, color: "var(--muted)", lineHeight: 1.7 }}>{t("socialAutofillNote")}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--muted)", fontSize: 11.5, fontWeight: 700 }}>
                    <span aria-hidden="true" style={{ flex: "1 1 auto", height: 1, background: "var(--border)" }} />
                    {t("orFillManually")}
                    <span aria-hidden="true" style={{ flex: "1 1 auto", height: 1, background: "var(--border)" }} />
                  </div>
                </>
              ) : null}

              <div id="pay-donor-fields" data-clarity-mask="True" data-hj-suppress="" data-private="" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 14 }}>
                <label style={{ display: "grid", gap: 7 }}>
                  <span style={labelStyle}>{t("firstName")} {!session?.user ? <b aria-hidden="true" style={{ color: "var(--red)" }}>*</b> : null}</span>
                  <input {...fieldProps("firstName")} required={!session?.user} value={firstName} onChange={(e) => setFirstName(e.target.value)} autoComplete="given-name" className="pay-field" style={fieldStyle} />
                  {fieldFeedback("firstName")}
                </label>
                <label style={{ display: "grid", gap: 7 }}>
                  <span style={labelStyle}>{t("lastName")}</span>
                  <input value={lastName} onChange={(e) => setLastName(e.target.value)} autoComplete="family-name" className="pay-field" style={fieldStyle} />
                </label>
                <label style={{ display: "grid", gap: 7 }}>
                  <span style={{ ...labelStyle, display: "inline-flex", alignItems: "center", gap: 5 }}>
                    {t("email")} <b aria-hidden="true" style={{ color: "var(--red)" }}>*</b>
                  </span>
                  {/* Latin-script data: isolated so bidi cannot reorder it. */}
                  <input {...fieldProps("email")} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" dir="ltr" className="pay-field" style={{ ...fieldStyle, unicodeBidi: "isolate" }} />
                  {fieldFeedback("email")}
                </label>
                <label style={{ display: "grid", gap: 7 }}>
                  <span style={{ ...labelStyle, display: "inline-flex", alignItems: "center", gap: 5 }}>
                    {t("phone")} <b aria-hidden="true" style={{ color: "var(--red)" }}>*</b>
                  </span>
                  {/* Country picker with every flag; the default flag is the
                      account's country, else where the visit came from. The
                      value is E.164, so it is usable as stored. */}
                  <div className="phone-input-wrapper pay-phone" dir="ltr">
                    <SearchablePhoneInput locale={locale}
                      defaultCountry={defaultCountry}
                      value={phone}
                      onChange={(value) => setPhone(value)}
                      forceDialCode
                      inputProps={{ ...fieldProps("phone"), required: true, autoComplete: "tel", name: "phone" }}
                      className="pay-phone-field"
                      inputClassName="pay-phone-input"
                      countrySelectorStyleProps={{ buttonClassName: "pay-phone-country", dropdownStyleProps: { className: "pay-phone-dropdown" } }}
                    />
                  </div>
                  {fieldFeedback("phone")}
                </label>
              </div>

              {donor ? (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, width: "fit-content", padding: "6px 12px", borderRadius: 999, background: "rgba(31,122,77,.1)", color: "var(--green)", fontSize: 12.5, fontWeight: 800 }}>
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                  {t("autofilledFromAccount")}
                </span>
              ) : null}

              <span style={{ display: "flex", alignItems: "flex-start", gap: 7, width: "100%", fontSize: 12, fontWeight: 800, color: "var(--red)", textAlign: "start", lineHeight: 1.75, minWidth: 0 }}>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--red)" strokeWidth="2" strokeLinecap="round" aria-hidden="true" style={{ flex: "0 0 auto", marginTop: 3 }}>
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 8h.01M12 11v5" />
                </svg>
                <span style={{ minWidth: 0, flex: "1 1 auto" }}>{t("dataAccuracyNote")}</span>
              </span>
            </div>

            {/* ── Payment method ─────────────────────────────────────────── */}
            <div className="pay-card" style={cardBox}>
              <h2 style={headingStyle}>
                <span aria-hidden="true" style={headingIcon}>
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="5.5" width="18" height="13" rx="2" />
                    <path d="M3 9.5h18" />
                  </svg>
                </span>
                {t("paymentMethod")}
              </h2>

              <div id="pay-methods" style={{ display: "flex", gap: 10 }}>
                {methods.filter((m) => planFrequency ? m.id === "card" : m.id !== "bank" || bankAvailable).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    data-pick={method === m.id ? "1" : ""}
                    onClick={() => setMethod(m.id)}
                    className="pay-method"
                    style={{ flex: "1 1 0", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 46, padding: "0 10px", border: "1px solid var(--border)", background: "#fff", borderRadius: 10, cursor: "pointer", fontFamily: "inherit", transition: "all .18s ease" }}
                  >
                    <span aria-hidden="true" style={{ flex: "0 0 auto", color: "var(--muted)" }}>
                      {m.icon}
                    </span>
                    {/* One word on phones so all three fit on a single row. */}
                    <span className="pay-method-label" style={{ fontWeight: 800, fontSize: 13.5, whiteSpace: "nowrap" }}>{m.label}</span>
                    <span className="pay-method-short" style={{ fontWeight: 800, fontSize: 13.5, whiteSpace: "nowrap" }}>{m.short}</span>
                  </button>
                ))}
              </div>

              {method === "bank" && selectedBank ? (
                <div style={{ display: "grid", gap: 12, padding: 16, background: "var(--sand)", border: "1px solid rgba(211,154,39,.4)", borderRadius: 10 }}>
                  <b style={{ fontSize: 13.5 }}>{t("bankHeading")}</b>
                  <label style={{ display: "grid", gap: 6 }}>
                    <span style={{ fontSize: 11, fontWeight: 800, color: "var(--muted)" }}>{t("bank")}</span>
                    <select value={bankId} onChange={(e) => setBankId(e.target.value)} style={{ height: 42, border: "1px solid var(--border)", borderRadius: 8, background: "#fff", padding: "0 12px", fontSize: 13.5, fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>
                      {banks.map((bank) => (
                        <option key={bank.id} value={bank.id}>
                          {bank.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {selectedBank.logo ? (
                      <img src={selectedBank.logo} alt="" style={{ width: 44, height: 44, flex: "0 0 auto", objectFit: "contain", background: "#fff", border: "1px solid var(--border)", borderRadius: 8 }} />
                    ) : null}
                    <span style={{ display: "grid", gap: 2, minWidth: 0 }}>
                      <b style={{ fontSize: 13.5 }}>{selectedBank.name}</b>
                      <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                        {t("acceptedCurrencies")}: {selectedBank.currencies.map((c) => c.code).join(" · ")}
                      </span>
                    </span>
                  </div>

                  {bankCurrencies.length > 1 ? (
                    <div role="radiogroup" aria-label={t("acceptedCurrencies")} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {bankCurrencies.map((c) => {
                        const active = c.code === chosenBankCurrency;
                        return (
                          <button
                            key={c.code}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => setBankCurrency(c.code)}
                            style={{ height: 30, padding: "0 12px", borderRadius: 999, border: `1px solid ${active ? "var(--gold)" : "var(--border)"}`, background: active ? "#fff" : "transparent", color: active ? "var(--deep)" : "var(--muted)", fontFamily: "inherit", fontSize: 12.5, fontWeight: 800, cursor: "pointer", transition: "all .18s ease" }}
                          >
                            {c.code}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {[
                    { key: `${selectedBank.id}:holder`, label: t("accountName"), value: selectedBank.holder, latin: false, dim: false },
                    { key: `${selectedBank.id}:swift`, label: "SWIFT / BIC", value: selectedBank.swift, latin: true, dim: false },
                    ...selectedBank.currencies.map((c) => ({
                      key: `${selectedBank.id}:iban:${c.code}`,
                      label: `IBAN · ${c.code}`,
                      value: formatIban(c.iban),
                      latin: true,
                      /* The IBANs the donor did not pick stay visible but step
                         back, so the one to copy is unmistakable. */
                      dim: bankCurrencies.length > 1 && c.code !== chosenBankCurrency,
                    })),
                  ].map((row) => (
                    <span key={row.key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "10px 12px", background: "#fff", border: `1px solid ${row.dim ? "var(--border)" : row.key.includes(":iban:") ? "var(--gold)" : "var(--border)"}`, borderRadius: 8, opacity: row.dim ? 0.55 : 1, transition: "opacity .18s ease, border-color .18s ease" }}>
                      <span style={{ display: "grid", gap: 2, minWidth: 0 }}>
                        <span style={{ fontSize: 11, fontWeight: 800, color: "var(--muted)" }}>{row.label}</span>
                        {/* An identifier is the one place break-all is allowed. */}
                        <b dir={row.latin ? "ltr" : undefined} style={{ fontSize: 13.5, unicodeBidi: row.latin ? "isolate" : undefined, wordBreak: "break-all" }}>
                          {row.value}
                        </b>
                      </span>
                      <button
                        type="button"
                        onClick={() => copy(row.key, row.value.replace(/\s/g, ""))}
                        aria-label={tCommon("share")}
                        className="pay-copy-btn"
                        style={{ flex: "0 0 auto", display: "grid", placeItems: "center", width: 36, height: 36, borderRadius: 8, border: "1px solid var(--border)", background: "#fff", color: copied === row.key ? "var(--green)" : "var(--muted)", cursor: "pointer", transition: "all .18s ease" }}
                      >
                        {copied === row.key ? (
                          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M20 6 9 17l-5-5" />
                          </svg>
                        ) : (
                          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <rect x="9" y="9" width="11" height="11" rx="2" />
                            <path d="M5 15V5a2 2 0 0 1 2-2h8" />
                          </svg>
                        )}
                      </button>
                    </span>
                  ))}

                  <span style={{ display: "flex", alignItems: "flex-start", gap: 7, fontSize: 12.5, color: "var(--deep)", lineHeight: 1.7 }}>
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--gold)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: "0 0 auto", marginTop: 3 }}>
                      <path d="M12 16V8M8 12l4-4 4 4" />
                      <path d="M4 20h16" />
                    </svg>
                    <span>{t("bankTransferUploadNote")}</span>
                  </span>
                </div>
              ) : null}

              {method === "card" && !needsOwnCardForm ? (
                <div style={{ display: "grid", gap: 12, justifyItems: "center", padding: "16px 14px", background: "var(--sand)", border: "1px solid var(--border)", borderRadius: 12 }}>
                  <span style={{ fontSize: 13.5, fontWeight: 800, color: cardRailUnavailable ? "var(--red)" : "var(--deep)", textAlign: "center", lineHeight: 1.8 }}>
                    {recurringCardUnavailable ? t("recurringCardUnavailable") : cardRailUnavailable ? t("cardUnavailable") : t("cardOnBankPage")}
                  </span>
                </div>
              ) : null}

              {method === "card" && needsOwnCardForm && gateway === "STRIPE" ? (
                /* Stripe's hosted card fields. The number, expiry and CVC are
                   iframes owned by Stripe; this page sees only "complete". */
                <div className="pay-stripe" style={{ display: "grid", gap: 12, padding: "16px 14px", background: "#fff", border: "1px solid var(--border)", borderRadius: 12 }}>
                  <Elements stripe={getStripePromise()}>
                    <StripePaymentStep ref={stripeRef} onReadyChange={onStripeReady} labelClass="block text-[12px] font-extrabold text-[var(--muted)] mb-1" />
                  </Elements>
                </div>
              ) : null}

              {method === "card" && needsOwnCardForm && gateway !== "STRIPE" ? (
                <div style={{ display: "grid", gap: 14 }}>
                  <SavedCardPicker cards={savedCards} value={selectedCardId} disabled={submitting} onChange={id => { cardInputTouched.current = true; setSelectedCardId(id); setCardCvc(""); setInvalidField(null); }} />
                  {/* The live card, filling in as the donor types and flipping
                      the secure fields; the brand is detected from the number. Latin-
                      script data: always LTR. */}
                  {!selectedCardId && <div data-clarity-mask="True" data-hj-suppress="" data-private="" className="pay-card-preview" dir="ltr" style={{ display: "flex", justifyContent: "center" }}>
                    <CardPreview number={cardNumber} expiry={cardExpiry} name={cardName || `${firstName} ${lastName}`.trim()} expiryLabel={t("cardExpiry")} />
                  </div>}
                  <div data-clarity-mask="True" data-hj-suppress="" data-private="" id="card-fields" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 14 }}>
                    {!selectedCardId && <label style={{ display: "grid", gap: 6, gridColumn: "1 / -1" }}>
                      <span style={{ fontSize: 12, fontWeight: 800, color: "var(--muted)" }}>{t("cardNumber")}</span>
                      <input
                        {...fieldProps("cardNumber")}
                        value={cardNumber}
                        onChange={(e) => { cardInputTouched.current = true; setCardNumber(digitsOnly(e.target.value, 19)); }}
                        inputMode="numeric"
                        autoComplete="cc-number"
                        dir="ltr"
                        aria-label={t("cardNumber")}
                        placeholder="•••• •••• •••• ••••"
                        style={{ ...cardFieldStyle, unicodeBidi: "isolate" }}
                      />
                      {fieldFeedback("cardNumber")}
                    </label>}
                    {!selectedCardId && <label style={{ display: "grid", gap: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 800, color: "var(--muted)" }}>{t("cardExpiry")}</span>
                      <input
                        {...fieldProps("cardExpiry")}
                        value={cardExpiry}
                        onChange={(e) => {
                          cardInputTouched.current = true;
                          const digits = digitsOnly(e.target.value, 4);
                          setCardExpiry(digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits);
                        }}
                        inputMode="numeric"
                        autoComplete="cc-exp"
                        dir="ltr"
                        aria-label={t("cardExpiry")}
                        placeholder="MM/YY"
                        style={{ ...cardFieldStyle, unicodeBidi: "isolate" }}
                      />
                      {fieldFeedback("cardExpiry")}
                    </label>}
                    <label style={{ display: "grid", gap: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 800, color: "var(--muted)" }}>CVC</span>
                      <input
                        {...fieldProps("cardCvc")}
                        type="password"
                        value={cardCvc}
                        onChange={(e) => { cardInputTouched.current = true; setCardCvc(digitsOnly(e.target.value, 4)); }}
                        inputMode="numeric"
                        autoComplete="cc-csc"
                        dir="ltr"
                        aria-label="CVC"
                        placeholder="•••"
                        style={{ ...cardFieldStyle, unicodeBidi: "isolate" }}
                      />
                      {fieldFeedback("cardCvc")}
                    </label>
                    {!selectedCardId && <label style={{ display: "grid", gap: 6, gridColumn: "1 / -1" }}>
                      <span style={{ fontSize: 12, fontWeight: 800, color: "var(--muted)" }}>{t("cardHolder")}</span>
                      <input value={cardName} onChange={(e) => { cardInputTouched.current = true; setCardName(e.target.value); }} autoComplete="cc-name" aria-label={t("cardHolder")} style={cardFieldStyle} />
                    </label>}
                  </div>
                </div>
              ) : null}

              {method === "paypal" ? (
                <div style={{ display: "grid", gap: 12, justifyItems: "center", padding: "16px 14px", background: "var(--sand)", border: "1px solid var(--border)", borderRadius: 12 }}>
                  <span style={{ fontSize: 13.5, fontWeight: 800, color: "var(--deep)", textAlign: "center", lineHeight: 1.8 }}>{t("paypalRedirect")}</span>
                </div>
              ) : null}
            </div>

            <section aria-label={tCart("totalForCurrency", { currency })} className="rounded-xl border bg-white p-4 space-y-2">
              {pricingReady ? items.map((item, index) => <div key={index} className="flex justify-between gap-3 text-sm"><span>{resolveTitle(item)}</span><b dir="ltr">{money.formatLocal(lineValue(item), { maximumFractionDigits: 2 })}</b></div>) : null}
              {pricingReady && teamSupportCharged > 0 ? <div className="flex justify-between gap-3 text-sm"><span>{tTeam("title")}</span><b dir="ltr">{money.formatLocal(lineValue({ amount: teamSupportCharged, local: teamSupportLocal }), { maximumFractionDigits: 2 })}</b></div> : null}
              <div className="flex justify-between gap-3 border-t pt-3 text-lg font-bold"><span>{tCart("totalForCurrency", { currency })}</span><b dir="ltr">{pricingReady ? money.formatLocal(payableDisplayTotal, { maximumFractionDigits: 2 }) : tSystem("processing")}</b></div>
            </section>
            {method === "card" && (currency === "USD" || inLocal) ? <PaymentCurrencyNotice gateway={gateway} currency={currency} amount={payableDisplayTotal} phone={phone} /> : null}
            {requiresVerificationChoice ? <AlbarakaVerificationChoice value={verificationMode} onChange={(next) => { verificationModeDirty.current = true; setVerificationMode(next); }} disabled={submitting} invalid={!verificationMode && error === t("verificationRequired")} /> : method === "card" && (gateway === "PAYFOR" || (gateway === "ALBARAKA" && planFrequency)) ? <AlbarakaVerificationChoice value={gateway === "PAYFOR" ? "3D" : albarakaSecurityMode} onChange={() => {}} fixed /> : null}

            {belowMinimum ? (
              <div role="alert" style={{ display: "grid", gap: 6, fontSize: 13, lineHeight: 1.7, fontWeight: 800, color: "var(--red)", padding: "10px 12px", background: "rgba(169,52,40,.06)", border: "1px solid rgba(169,52,40,.3)", borderRadius: 8 }}>
                {tGive("belowMinCheckout", { amount: minLabel })}
                <Link href={miaPath("cart", locale)} style={{ color: "var(--deep)", textDecoration: "underline" }}>
                  {tGive("editInCart")}
                </Link>
              </div>
            ) : null}

            {planFrequency && items.some(item => item.freqKey === "once") ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm leading-7 text-emerald-900">{mixedCartNotice(locale)}</p> : null}
            {planFrequency && nextChargeText ? (
              <div className="pay-recurring-terms" style={{ display: "grid", gap: 2, fontSize: 12.5, lineHeight: 1.7, color: "var(--deep)", padding: "10px 12px", background: "var(--sand)", border: "1px solid rgba(211,154,39,.4)", borderRadius: 8 }}>
                <b>{tCommon(planFrequency === "DAILY" ? "freqDaily" : planFrequency === "FRIDAY" ? "freqFriday" : "freqMonthly")}</b>
                <span>{tRecurring("firstChargeToday", { cadence: tRecurring(planFrequency === "DAILY" ? "cadenceDaily" : planFrequency === "FRIDAY" ? "cadenceFriday" : "cadenceMonthly") })}</span>
                <span>{recurringBillingPolicy(locale, planFrequency)}</span>
                <span style={{ color: "var(--muted)" }}>{tRecurring("nextChargeOn", { date: nextChargeText })}</span>
              </div>
            ) : null}

            {method === "paypal" ? (
              <button
                type="submit"
                disabled={submitting || !items.length || !pricingReady || belowMinimum}
                className="pay-paypal"
                style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, width: "100%", height: 52, border: 0, borderRadius: 8, background: "#FFC439", color: "#10212B", fontFamily: "inherit", fontWeight: 900, fontSize: 15, cursor: "pointer", boxShadow: "0 6px 16px rgba(255,196,57,.35)", boxSizing: "border-box", transition: "filter .18s ease, transform .18s ease" }}
              >
                <b style={{ fontStyle: "italic", fontWeight: 900, color: "#253B80", letterSpacing: "-.02em" }}>PayPal</b>
                <span aria-hidden="true" style={{ width: 1, height: 20, background: "rgba(16,33,43,.2)" }} />
                {submitting ? tSystem("processing") : t("ctaComplete")}
              </button>
            ) : (
              <button
                type="submit"
                disabled={submitting || !items.length || !pricingReady || belowMinimum || (method === "card" && cardRailUnavailable)}
                className="mia-card-cta"
                aria-busy={submitting}
                style={{ width: "100%", minHeight: 52, padding: "8px 14px", border: 0, borderRadius: 8, background: "var(--red)", color: "#fff", fontFamily: "inherit", fontWeight: 900, fontSize: 16, cursor: submitting ? "progress" : "pointer", opacity: submitting ? 0.85 : 1, boxShadow: "var(--shadow-cta)", transition: "filter .18s ease" }}
              >
                {submitting && <span aria-hidden="true" className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white align-middle me-2" />}
                {submitting
                  ? tSystem("processing")
                  : method === "bank" ? t("ctaBankContinue") : t("ctaComplete")}
              </button>
            )}

            {method === "card" && !session?.user ? (
              <TurnstileWidget ref={turnstileRef} onToken={setTurnstileToken} />
            ) : null}

            {activeBankPayment && <PaymentResultWatcher donationId={activeBankPayment.id} token={activeBankPayment.token} locale={locale} />}
            {error ? (
              <p role="alert" style={{ margin: 0, textAlign: "center", fontSize: 13, fontWeight: 800, color: "var(--red)" }}>
                {error}
              </p>
            ) : null}

            <p style={{ margin: 0, display: "flex", alignItems: "flex-start", justifyContent: "center", gap: 7, textAlign: "start", fontSize: 12.5, lineHeight: 1.75, color: "var(--muted)" }}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: "0 0 auto", marginTop: 3 }}>
                <rect x="5" y="10.5" width="14" height="9" rx="1.5" />
                <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" />
              </svg>
              {t("secureNote")}
            </p>
          </form>
        </div>
      </section>
    </div>
  );
}

const cardBox: CSSProperties = {
  display: "grid",
  gap: 14,
  padding: 26,
  background: "#fff",
  border: "1px solid var(--border)",
  borderRadius: 14,
};

const headingStyle: CSSProperties = {
  margin: 0,
  display: "flex",
  alignItems: "center",
  gap: 10,
  fontSize: 20,
  fontWeight: 900,
};

const headingIcon: CSSProperties = {
  display: "grid",
  placeItems: "center",
  width: 32,
  height: 32,
  borderRadius: 9,
  background: "var(--sand)",
  color: "var(--gold)",
};

const labelStyle: CSSProperties = { fontSize: 12.5, fontWeight: 800, color: "var(--deep)" };

