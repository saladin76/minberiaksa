/**
 * Per-channel on/off switches for donations (owner, 2026-12-20).
 *
 * The emergency switch (lib/site-security/emergency.ts) is all-or-nothing: it
 * stops every payment at once. These are the finer instruments — close one
 * channel and leave the rest open: stop new recurring plans while a gateway's
 * subscription rail is being fixed, or require a sign-in for card donations
 * while a card-testing bot is about, without turning the whole site off.
 *
 * Two rules hold this file honest:
 *
 *  1. A switch is refused where the order is CREATED, never only hidden in the
 *     checkout. The browser is not the security boundary; a bot posts straight
 *     to the API. `donationChannelRefusal` is called from every creation path.
 *
 *  2. Anything other than an explicit `false` written by an admin means ON — a
 *     missing document, a malformed value, a database read that times out. The
 *     emergency switch is built the same way and for the same reason: a fault
 *     in this code must never close a donation channel by accident. Closing is
 *     a decision, not a failure mode.
 *
 * Existing recurring plans are untouched by `recurringDonations`: it refuses
 * the creation of NEW plans only, so nobody's standing giving stops because an
 * admin flipped a switch.
 */

export const FEATURE_KEYS = [
  "recurringDonations",
  "guestCardDonations",
  "bankTransfer",
  "paypal",
] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

export const isFeatureKey = (value: unknown): value is FeatureKey =>
  typeof value === "string" && (FEATURE_KEYS as readonly string[]).includes(value);

export type FeatureState = {
  enabled: boolean;
  /** ISO string of the last change; null while the switch has never been touched. */
  changedAt: string | null;
  changedBy: string | null;
  /** Why it was closed. Required when closing, cleared when re-opening. */
  reason: string | null;
};

export type FeatureSwitches = Record<FeatureKey, FeatureState>;

/** The state of an untouched switch, and the state any unreadable value falls back to. */
export const OPEN: FeatureState = Object.freeze({
  enabled: true,
  changedAt: null,
  changedBy: null,
  reason: null,
});

export function defaultSwitches(): FeatureSwitches {
  return Object.fromEntries(FEATURE_KEYS.map((key) => [key, { ...OPEN }])) as FeatureSwitches;
}

/**
 * A stored document into switches. Only `enabled === false` closes a channel:
 * `undefined`, `null`, `0`, `"false"` and every other shape read as open, so a
 * half-written or hand-edited document cannot silently refuse donations.
 */
export function normalizeSwitches(raw: unknown): FeatureSwitches {
  const row = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = defaultSwitches();
  for (const key of FEATURE_KEYS) {
    const value = row[key];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const state = value as Record<string, unknown>;
    out[key] = {
      enabled: state.enabled !== false,
      changedAt: typeof state.changedAt === "string" ? state.changedAt : null,
      changedBy: typeof state.changedBy === "string" ? state.changedBy : null,
      reason: typeof state.reason === "string" && state.reason.trim() ? state.reason.trim().slice(0, 300) : null,
    };
  }
  return out;
}

/** The error code each closed channel answers with, so the checkout can tell them apart. */
export const REFUSAL_CODE: Record<FeatureKey, string> = {
  recurringDonations: "RECURRING_DISABLED",
  guestCardDonations: "GUEST_CARD_DISABLED",
  bankTransfer: "BANK_TRANSFER_DISABLED",
  paypal: "PAYPAL_DISABLED",
};

/**
 * Which switch, if any, refuses this order. Pure so the routes and the tests
 * agree on the rules without a database.
 *
 * `recurring` must be true for EVERY cadence a new plan can have — daily,
 * Friday, monthly and Ramadan — and on every rail (Albaraka, Stripe). A
 * cadence missed here is a switch that lies to the admin who flipped it.
 */
export function refusedBy(
  switches: FeatureSwitches,
  order: { paymentMethod: string; recurring: boolean; signedIn: boolean },
): FeatureKey | null {
  const method = String(order.paymentMethod || "").toUpperCase();
  if (order.recurring && !switches.recurringDonations.enabled) return "recurringDonations";
  if (method === "BANK_TRANSFER" && !switches.bankTransfer.enabled) return "bankTransfer";
  if (method === "PAYPAL" && !switches.paypal.enabled) return "paypal";
  if (method === "CARD" && !order.signedIn && !switches.guestCardDonations.enabled) return "guestCardDonations";
  return null;
}
