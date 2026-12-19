import { paymentResultTarget } from "./payment-handoff";
import type { MinbarCartItem } from "./cart";
import { rememberGuestDonationAccess, resolveGuestDonationAccess } from "../donations/guest-access-client";
import { lineLocal, type LocalAmount } from "@/lib/minbar/donation-amount";
import type { MinbarProject } from "./projects";
import { orderTypeForItems, type OrderType } from "@/lib/donations/recurring-schedule";
import { readConciergeAssisted, readConciergeTouched } from "@/lib/ai/concierge/client";
import { getDonationAttributionPayload } from "@/lib/attribution/client-payload";

/**
 * The Minbar checkout's payment driver.
 *
 * `Minbar/بيانات الدفع.dc.html` has no backend, so its form submits nothing.
 * This is the sequence the site actually runs, drawn from the existing
 * `components/CartPaymentDialog.tsx`, which is the reference implementation for
 * every gateway rail:
 *
 *   1. `POST /api/cart/payment`  the server re-resolves every project,
 *      recomputes the amount, and creates a PENDING donation.
 *   2. the gateway is chosen from the donation's currency and the admin
 *      switches (`resolveGateway`), never by the browser.
 *   3. card rails post a signed HTML form to the bank's 3-D Secure page
 *      (`/api/payfor/3dpay/initiate` or `/api/albaraka/3d/initiate`); Stripe
 *      confirms a payment intent instead.
 *   4. the bank redirects to its callback, which lands the donor on
 *      `/{locale}/success/{donationId}`.
 *
 * The rule the handoff states and this honours: the browser's cart is display
 * state and is never the basis for a charge. What is posted is a list of
 * campaign **ids** and amounts  and, for a row that gives to a category as a
 * whole, category ids and amounts; the server prices them.
 *
 * One deliberate simplification against the reference: the bank form is always
 * submitted into the current tab (`_self`) rather than a popup. The reference
 * opens a popup on desktop and skips it on mobile and in in-app browsers,
 * because there `window.open` returns a truthy but invisible window and the
 * donor sees nothing happen. A full-page redirect is the path that works
 * everywhere, and 3-D Secure is a page that should own the screen.
 */

/** How the server names the payment rails. */
export type CheckoutMethod = "CARD" | "PAYPAL" | "BANK_TRANSFER";

export interface CheckoutDonor {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}

export interface CreateDonationInput {
  items: readonly MinbarCartItem[];
  /** Every published project, used to resolve a cart slug to a campaign id. */
  projects: readonly MinbarProject[];
  /** Slugs in every language → campaign id, for rows added on another language's pages. */
  projectAliases?: Readonly<Record<string, string>>;
  currency: string;
  routingPhone?: string;
  expectedGateway?: string;
  locale: string;
  method: CheckoutMethod;
  /**
   * The "support the team" amount chosen in the basket (USD), 0 for none.
   * Belongs to the whole order: with a recurring row it is charged with every
   * instalment, otherwise once.
   */
  teamSupport: number;
  teamSupportLocal?: LocalAmount;
  expectedTotal?: number;
  /**
   * Recurring basket only: true charges the team support with every
   * instalment (the default), false charges it once with the first payment.
   */
  teamSupportRecurring: boolean;
  /** Present when the donor is not signed in. */
  guest: CheckoutDonor | null;
  /** Referral code from the visit, if the campaign-link layer captured one. */
  referralCode?: string | null;
  /**
   * Cloudflare Turnstile token for a guest card checkout. The server rejects a
   * guest CARD order without one once `TURNSTILE_SECRET_KEY` is set (see
   * `app/api/cart/payment/route.ts`), so the checkout page must pass the token
   * its widget produced. Single-use: a retry needs a fresh one.
   */
  turnstileToken?: string | null;
  /**
   * Bank transfer only: the published account the donor was shown and the
   * currency of the IBAN they picked, so the finance review knows where to
   * look for the money.
   */
  bank?: { slug: string; currency: string } | null;
}

export interface CreatedDonation {
  id: string;
  /**
   * The guest's key to the success page and documents, carried as `?t=`.
   * A signed-in donor is let in by their session and it is harmless to them.
   */
  accessToken: string | null;
  /** Set when the cart contained a recurring item and a plan was created. */
  subscriptionId: string | null;
  /**
   * Bank transfer only: the secret that lets a guest reach the receipt upload
   * page. Appended to the redirect as `?t=`; a signed-in owner is let in by
   * their session regardless.
   */
  bankTransferToken: string | null;
}

/** Everything a bank's 3-D Secure page needs, as the initiate route returns it. */
export interface GatewayForm {
  actionUrl: string;
  method?: "GET" | "POST";
  fields: Record<string, string>;
}

/** The three kinds of line the order API takes. */
/** A gift, as the order API takes it on a campaign line. */
export interface OrderGift {
  recipientName: string;
  recipientPhone: string | null;
  recipientEmail: string | null;
  message: string | null;
  channels: Array<"EMAIL" | "WHATSAPP">;
  showAmount: boolean;
  card?: { occasion: string; theme: string; accent: number; font: string; signature: string | null; anonymous: boolean };
  sendAt?: string;
}

export interface OrderLines {
  /* `amount` is USD; `local` is the figure as the donor gave it in their
     currency, charged exactly when the order is in that currency. */
  items: Array<{ campaignId: string; amount: number; local?: LocalAmount; shareCount?: number; gift?: OrderGift }>;
  categoryItems: Array<{ categoryId: string; amount: number; local?: LocalAmount }>;
  /**
   * Waqf rows carry no amount: the server prices them from the fixed unit
   * price, so a basket edited by hand cannot buy a metre for a dollar.
   */
  waqfItems: Array<{ unit: "share" | "meter"; count: number; donorName: string; onBehalf: string; gift?: OrderGift }>;
}

/** A basket gift as the order API takes it — the same for a campaign line and a waqf line. */
function orderGift(gift: NonNullable<MinbarCartItem["gift"]>): OrderGift {
  return {
    recipientName: gift.recipientName,
    recipientPhone: gift.recipientPhone || null,
    recipientEmail: gift.recipientEmail || null,
    message: gift.message || null,
    channels: gift.channels.map((c) => (c === "email" ? ("EMAIL" as const) : ("WHATSAPP" as const))),
    showAmount: gift.showAmount,
    ...(gift.card ? { card: gift.card } : {}),
    ...(gift.sendAt ? { sendAt: gift.sendAt } : {}),
  };
}

/**
 * Cart items as the order API wants them.
 *
 * A cart row carries a project **slug**; the API keys on the campaign id. The
 * mapping uses the project list the checkout page was already given, so no
 * extra request is needed and an item whose project has since been unpublished
 * simply drops out rather than failing the whole order.
 *
 * A row that gives to a category already carries the category's id, so it
 * passes through as a category line; the API checks that the category exists.
 */
export function toOrderItems(
  items: readonly MinbarCartItem[],
  projects: readonly MinbarProject[],
  /**
   * Every published campaign's slug in EVERY language (and its id) → id. A
   * row added on /en carries the English slug, which the /ar project list does
   * not have; without this the row was dropped.
   */
  aliases: Readonly<Record<string, string>> = {}
): OrderLines & { unmatched: MinbarCartItem[]; lineFrequencies: MinbarCartItem["freqKey"][] } {
  const bySlug = new Map(projects.flatMap((project) => [[project.slug, project.id], [project.id, project.id]]));
  const lines: OrderLines & { unmatched: MinbarCartItem[]; lineFrequencies: MinbarCartItem["freqKey"][] } = { items: [], categoryItems: [], waqfItems: [], unmatched: [], lineFrequencies: [] };
  const campaignFrequencies: MinbarCartItem["freqKey"][] = [], categoryFrequencies: MinbarCartItem["freqKey"][] = [], waqfFrequencies: MinbarCartItem["freqKey"][] = [];

  for (const item of items) {
    const local = lineLocal(item);
    const campaignId = item.projectId ? bySlug.get(item.projectId) ?? aliases[item.projectId] : undefined;
    if (campaignId) {
      campaignFrequencies.push(item.freqKey);
      lines.items.push({
        campaignId,
        amount: item.amount,
        ...(local ? { local } : {}),
        ...(item.shareCount ? { shareCount: item.shareCount } : {}),
        ...(item.gift ? { gift: orderGift(item.gift) } : {}),
      });
    }
    else if (item.categoryId) {
      categoryFrequencies.push(item.freqKey);
      lines.categoryItems.push({ categoryId: item.categoryId, amount: item.amount, ...(local ? { local } : {}) });
    }
    else if (item.waqf) {
      waqfFrequencies.push(item.freqKey);
      lines.waqfItems.push({
        unit: item.waqf.unit,
        count: item.waqf.count,
        donorName: item.waqf.donorName.trim(),
        onBehalf: item.waqf.onBehalf.trim(),
        ...(item.gift ? { gift: orderGift(item.gift) } : {}),
      });
    }
    else {
      // Nothing the server can price: a generic intention with no target, or
      // a project that has since been unpublished. Reported, never dropped.
      lines.unmatched.push(item);
    }
  }

  lines.lineFrequencies = [...campaignFrequencies, ...categoryFrequencies, ...waqfFrequencies];
  return lines;
}

/**
 * The basket holds rows the order cannot carry. Thrown before anything is
 * sent: charging the rest silently would take less than the donor was shown,
 * and sending nothing used to surface as "we are fixing the problem".
 */
export class UnpayableItemsError extends Error {
  constructor(readonly items: MinbarCartItem[]) {
    super("unpayable-items");
  }
}

/** The order API refused the order; `message` is its reason. */
export class OrderRejectedError extends Error {
  /** `code` is the server's machine-readable reason, when it sends one. */
  constructor(message: string, readonly status: number, readonly code?: string, readonly gateway?: string) {
    super(message);
  }
}

/**
 * The one type the order carries: `ONE_TIME`, or the cadence of the plan.
 *
 * The order API takes one type for the whole order, so a cart holding any
 * recurring row is a plan at that row's cadence. One-time rows join the
 * first charge only; each recurring cadence receives an independent plan. This used to return `MONTHLY` for every recurring row, so a
 * donor who chose "daily" or "every Friday" was billed monthly  the contract
 * mismatch in `DEPLOYED_VS_DESIGN_AUDIT.md` § P0.2. The mapping now lives in
 * `lib/donations/recurring-schedule.ts` and is pinned by its tests.
 */
export function orderType(items: readonly MinbarCartItem[]): OrderType {
  return orderTypeForItems(items);
}

/**
 * The schedule the order carries: the chosen day/time of the row that sets
 * the order's cadence (`orderTypeForItems` takes the first recurring row, so
 * this does too). Absent for one-time orders and rows added elsewhere.
 */
export function orderSchedule(items: readonly MinbarCartItem[]): MinbarCartItem["schedule"] {
  return items.find((item) => item.freqKey !== "once")?.schedule;
}

/**
 * The browser's IANA zone, for the plan's Friday / month-day resolution. The
 * server validates it and falls back to UTC; it is never used for the charge
 * itself, only to say which day "Friday" is for this donor.
 */
export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * Create the PENDING donation.
 *
 * Throws with the server's message when the order is rejected, so the form can
 * say what went wrong rather than failing silently.
 */
function conciergeMarker(): { sessionId: string; intent: string | null; campaignId: string | null } | null {
  const assist = readConciergeAssisted();
  return assist ? { sessionId: assist.sessionId, intent: assist.intent, campaignId: assist.campaignId } : null;
}

export async function createDonation(input: CreateDonationInput): Promise<CreatedDonation> {
  const { items, categoryItems, waqfItems, unmatched, lineFrequencies } = toOrderItems(input.items, input.projects, input.projectAliases);
  if (unmatched.length) throw new UnpayableItemsError(unmatched);
  if (items.length === 0 && categoryItems.length === 0 && waqfItems.length === 0) throw new Error("cart-empty");

  const response = await fetch("/api/cart/payment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items,
      ...(categoryItems.length ? { categoryItems } : {}),
      ...(waqfItems.length ? { waqfItems } : {}),
      currency: input.currency,
      routingPhone: input.routingPhone, expectedGateway: input.expectedGateway,
      /* The basket stores USD (plus each line's exact local figure); the
         server charges a line given in `currency` as given and converts the
         rest and the team support at its rate. Sent raw, a $1 row shown as
         ≈49 TL was charged 1 TL. */
      amountsIn: "USD",
      ...(input.expectedTotal !== undefined ? { expectedTotal: input.expectedTotal } : {}),
      type: orderType(input.items),
      lineFrequencies,
      schedules: Object.fromEntries(["daily", "friday", "monthly"].map(cadence => [cadence, input.items.find(row => row.freqKey === cadence)?.schedule ?? null])),
      timezone: browserTimezone(),
      ...(orderType(input.items) !== "ONE_TIME" && orderSchedule(input.items) ? { schedule: orderSchedule(input.items) } : {}),
      teamSupport: input.teamSupport > 0 ? input.teamSupport : 0,
      ...(input.teamSupport > 0 && input.teamSupportLocal ? { teamSupportLocal: input.teamSupportLocal } : {}),
      teamSupportRecurring: input.teamSupportRecurring,
      /* Analytics only: marks an order whose basket went through the concierge. */
      ...(conciergeMarker() ? { concierge: conciergeMarker() } : {}),
      /* Analytics only: this browser talked to the concierge before (indirect influence). */
      ...(readConciergeTouched() ? { conciergeTouch: readConciergeTouched() } : {}),
      /* Where the donor came from (UTM, click ids, landing page), kept in
         cookies by `AttributionCapture`. Feeds the dashboard's "مصدر التبرع". */
      attribution: getDonationAttributionPayload(),
      paymentMethod: input.method,
      locale: input.locale,
      ...(input.referralCode ? { referralCode: input.referralCode } : {}),
      ...(input.turnstileToken ? { turnstileToken: input.turnstileToken } : {}),
      ...(input.method === "BANK_TRANSFER" && input.bank
        ? { bankSlug: input.bank.slug, bankCurrency: input.bank.currency }
        : {}),
      ...(input.guest
        ? {
            guest: {
              firstName: input.guest.firstName,
              lastName: input.guest.lastName,
              email: input.guest.email,
              phone: input.guest.phone,
            },
          }
        : {}),
    }),
  });

  const payload = (await response.json().catch(() => null)) as
    | {
        donation?: { id: string; accessToken?: string | null };
        subscription?: { id: string };
        donations?: Array<{ id: string; accessToken?: string | null }>;
        oneTimeDonation?: { id: string; accessToken?: string | null } | null;
        bankTransfer?: { accessToken: string };
        error?: string;
        code?: string;
        gateway?: string;
      }
    | null;

  if (!response.ok || !payload?.donation?.id) {
    throw new OrderRejectedError(payload?.error || "order-failed", response.status, payload?.code, payload?.gateway);
  }

  // Preserve the server-issued read credential before a payment redirect.
  rememberGuestDonationAccess(payload.donation.id, payload.donation.accessToken);
  for (const row of payload.donations ?? []) rememberGuestDonationAccess(row.id, row.accessToken);
  if (payload.oneTimeDonation) rememberGuestDonationAccess(payload.oneTimeDonation.id, payload.oneTimeDonation.accessToken);

  return {
    id: payload.donation.id,
    accessToken: payload.donation.accessToken ?? null,
    subscriptionId: payload.subscription?.id ?? null,
    bankTransferToken: payload.bankTransfer?.accessToken ?? null,
  };
}

/**
 * Create the PayPal order for a donation and get the URL to send the donor
 * to. Only the donation id (and a guest's access token) is sent: the server
 * reads the amount and currency from the donation itself.
 */
export async function startPayPalPayment(donationId: string, locale: string, accessToken: string | null): Promise<string> {
  const response = await fetch("/api/paypal/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ donationId, locale, ...(accessToken ? { t: accessToken } : {}) }),
  });
  const payload = (await response.json().catch(() => null)) as { approveUrl?: string; error?: string } | null;
  if (!response.ok || !payload?.approveUrl) throw new Error(payload?.error || "paypal-failed");
  return payload.approveUrl;
}

/**
 * Ask the bank rail for a signed 3-D Secure form.
 *
 * Albaraka signs the card fields into the request MAC, so its card details go
 * to our server to be signed. PayFor leaves them out of its hash, so the
 * browser appends them below and the card number never reaches this origin 
 * which is the constraint the handoff states for this page.
 */
export async function initiateBankPayment(
  donationId: string,
  locale: string,
  gateway: "PAYFOR" | "ALBARAKA",
  card?: { number: string; expiry: string; cvv: string; holder: string },
  securityMode?: "2D" | "3D",
  savedCardId?: string,
  cardLast4?: string,
): Promise<GatewayForm> {
  const endpoint = gateway === "ALBARAKA" ? "/api/albaraka/3d/initiate" : "/api/payfor/3dpay/initiate";

  const response = await fetch(endpoint, {
    method: "POST",
    // A lost reply is resolved against this order, never by sending a second sale.
    signal: AbortSignal.timeout(90_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      donationId,
      locale,
      ...(savedCardId ? { savedCardId } : {}),
      ...(/^\d{4}$/.test(cardLast4 ?? "") ? { cardLast4 } : {}),
      ...(gateway === "ALBARAKA" && card ? { card } : {}),
      ...(gateway === "ALBARAKA" && securityMode ? { securityMode } : {}),
    }),
  });

  const payload = (await response.json().catch(() => null)) as (GatewayForm & { error?: string; code?: string }) | null;
  // A refusal (e.g. "Invalid card number") carries its reason to the form instead of "we are fixing it".
  if (!response.ok || !payload?.actionUrl) {
    throw new OrderRejectedError(payload?.error || "gateway-failed", response.status, payload?.code);
  }

  return { actionUrl: payload.actionUrl, method: payload.method === "GET" ? "GET" : "POST", fields: payload.fields ?? {} };
}

/**
 * Whether the signed-in donor may use the test-only "3DS before the first
 * charge" flow for a brand new recurring signup. Always ask the server: this
 * never decides the real gate, which lives in
 * `POST /api/albaraka/new-signup-3ds/initiate` and is re-checked there from
 * the database on every call regardless of what this returns.
 */
export async function newSignup3dsTestEligible(): Promise<boolean> {
  try {
    const response = await fetch("/api/users/me/albaraka-new-signup-3ds-eligible", { cache: "no-store" });
    if (!response.ok) return false;
    const payload = (await response.json().catch(() => null)) as { eligible?: boolean } | null;
    return payload?.eligible === true;
  } catch {
    return false;
  }
}

/**
 * The test-only sibling of `initiateBankPayment`: a brand new recurring
 * (daily/Friday/monthly) plan's first card goes through a real bank 3DS
 * authentication first, and the first charge itself follows automatically
 * once the bank confirms it  from `/api/albaraka/3d/callback`, not from this
 * call. Returns the same `{ actionUrl, fields }` shape so the caller submits
 * it exactly like any other gateway form (`submitGatewayForm`).
 */
export async function initiateNewRecurringSignup3DS(
  donationId: string,
  subscriptionId: string,
  locale: string,
  card?: { number: string; expiry: string; cvv: string; holder: string },
  savedCardId?: string,
): Promise<GatewayForm> {
  const response = await fetch("/api/albaraka/new-signup-3ds/initiate", {
    method: "POST",
    signal: AbortSignal.timeout(30_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ donationId, subscriptionId, locale, ...(savedCardId ? { savedCardId } : {}), ...(card ? { card } : {}) }),
  });
  const payload = (await response.json().catch(() => null)) as (GatewayForm & { error?: string; code?: string }) | null;
  if (!response.ok || !payload?.actionUrl) {
    throw new OrderRejectedError(payload?.error || "gateway-failed", response.status, payload?.code);
  }
  return { actionUrl: payload.actionUrl, method: payload.method === "GET" ? "GET" : "POST", fields: payload.fields ?? {} };
}

/**
 * Post the bank's form and hand the screen over to its 3-D Secure page.
 *
 * `browserFields` are the card values the gateway does not sign  PayFor only.
 * Appending anything for Albaraka would break its MAC, so the caller passes
 * nothing there.
 */
export function submitGatewayForm(form: GatewayForm, browserFields: Record<string, string> = {}): void {
  if (form.method === "GET") {
    window.location.assign(paymentResultTarget(form.actionUrl, window.location.origin));
    return;
  }
  const element = document.createElement("form");
  element.setAttribute("data-clarity-mask", "True");
  element.setAttribute("data-hj-suppress", "");
  element.setAttribute("data-private", "");
  element.method = "POST";
  element.action = form.actionUrl;
  element.target = "_self";

  for (const [name, value] of Object.entries({ ...form.fields, ...browserFields })) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = String(value ?? "");
    element.appendChild(input);
  }

  document.body.appendChild(element);
  element.submit();
  document.body.removeChild(element);
}

/**
 * Mark a donation failed when the rail could not be reached at all.
 *
 * Without this the row sits PENDING forever and shows up in reconciliation as
 * an unexplained gap. Best-effort: a failure to record a failure must not
 * replace the message the donor is about to be shown.
 */
export async function markDonationFailed(donationId: string, reason: string): Promise<void> {
  try {
    // The donor's guest token proves it is their donation (the server requires it, 2026-11-18).
    let token: string | null = null;
    try { token = resolveGuestDonationAccess(donationId); } catch { token = null; }
    await fetch(`/api/donations/${donationId}/fail${token ? `?t=${encodeURIComponent(token)}` : ""}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
  } catch {
    /* Nothing more to do here. */
  }
}

/**
 * Ask the site's own charge route for the Stripe PaymentIntent secret.
 *
 * The route creates a PaymentIntent for a one-time gift and a real monthly
 * Stripe Subscription for a monthly plan (its first invoice's intent is what
 * comes back); the browser then confirms with `stripe.js`, so card data goes
 * from the donor to Stripe and never through this origin. Daily and Friday
 * plans never reach Stripe  they run on Albaraka.
 */
export async function chargeWithStripe(donationId: string, locale: string): Promise<{ clientSecret: string }> {
  const response = await fetch("/api/stripe/charge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ donationId, locale }),
  });

  const payload = (await response.json().catch(() => null)) as
    | { clientSecret?: string; error?: string }
    | null;

  if (!response.ok || !payload?.clientSecret) throw new Error(payload?.error || "stripe-failed");
  return { clientSecret: payload.clientSecret };
}

