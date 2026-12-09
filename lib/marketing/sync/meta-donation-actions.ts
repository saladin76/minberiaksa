/** Which of Meta Insights' action rows count as a donation, and how many. Pure, so it is tested directly. */
function asString(value: unknown): string | null { return typeof value === "string" && value.trim() ? value.trim() : null; }
function asNumber(value: unknown): number { if (typeof value === "number" && Number.isFinite(value)) return value; if (typeof value === "string") { const n = Number(value); return Number.isFinite(n) ? n : 0; } return 0; }

function isDonationActionType(type: string | null): boolean {
  if (!type) return false;
  const t = type.toLowerCase();
  return (
    t === "purchase" ||
    t.endsWith(".purchase") ||
    t.includes("pixel_purchase") ||
    t.includes("onsite_conversion.purchase") ||
    t.includes("offsite_conversion.fb_pixel_purchase") ||
    t.includes("donate") ||
    t.includes("donation") ||
    t.includes("completepayment") ||
    t.includes("complete_payment")
  );
}

/**
 * One donation reaches Meta as a Purchase and a Donate, and Insights then lists the same conversion
 * under several overlapping action types (`purchase`, `omni_purchase`,
 * `offsite_conversion.fb_pixel_purchase`, `onsite_web_purchase`, the `donate_*` family ...). Adding
 * them all up counted each donation several times, so "platform conversions" read far above the
 * truth and hid real gaps. Exactly ONE type is read: the first of this list that the row carries.
 */
const DONATION_ACTION_PRIORITY = [
  "offsite_conversion.fb_pixel_purchase",
  "purchase",
  "omni_purchase",
  "onsite_web_purchase",
  "donate_website",
  "donate_total",
  "offsite_conversion.fb_pixel_donate",
  "donate",
] as const;

function canonicalDonationAction(list: unknown): Record<string, unknown> | null {
  if (!Array.isArray(list)) return null;
  const byType = new Map<string, Record<string, unknown>>();
  for (const action of list) {
    if (!action || typeof action !== "object") continue;
    const record = action as Record<string, unknown>;
    const type = asString(record.action_type)?.toLowerCase();
    if (type && !byType.has(type)) byType.set(type, record);
  }
  for (const type of DONATION_ACTION_PRIORITY) { const hit = byType.get(type); if (hit) return hit; }
  // An account whose only donation signal is a custom or renamed event: still one type, never a sum.
  for (const [type, record] of byType) if (isDonationActionType(type)) return record;
  return null;
}

export function donationCountFromActions(actions: unknown): number {
  const hit = canonicalDonationAction(actions);
  return hit ? asNumber(hit.value) : 0;
}

export function donationValueFromActions(actions: unknown, actionValues: unknown): number {
  // The value is read under the SAME type as the count, so the two always describe the same events.
  const counted = asString(canonicalDonationAction(actions)?.action_type)?.toLowerCase();
  if (!counted || !Array.isArray(actionValues)) return 0;
  for (const action of actionValues) {
    if (!action || typeof action !== "object") continue;
    const record = action as Record<string, unknown>;
    if (asString(record.action_type)?.toLowerCase() === counted) return asNumber(record.value);
  }
  return 0;
}
