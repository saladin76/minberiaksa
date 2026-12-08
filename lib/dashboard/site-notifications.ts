export type SiteNotification = { id: string; at: string; title: string; message: string; kind: "payment" | "subscription" | "account" | "site"; href: string | null };

/** Explicit public-site origins; a staff action can never enter by its title alone. */
/* "X started a payment" is not news: the same donation follows as confirmed, pending or failed, so each
   donation rang two or three times and seventeen of every thirty notifications were this one line.
   It stays in the activity log; only the notifications leave it out (dashboard review, 2026-12-07). */
export const SITE_ACTIVITY_WHERE = { OR: [{ stream: "SITE" }, { stream: "DONOR", actorRole: "DONOR" }], NOT: { action: { endsWith: "_CHECKOUT_START" } } };
export const SITE_PAYMENT_WHERE = {
  provider: { in: ["ALBARAKA", "PAYFOR", "STRIPE", "PAYPAL"] },
  providerOrderId: { not: null },
  OR: [{ billingReason: { not: "subscription_test_cycle" } }, { billingReason: null }, { billingReason: { isSet: false } }],
  /* A failed attempt the donor made good within 24 hours is hidden here as on the dashboard home. */
  AND: [{ OR: [{ overviewRecoveredByDonationId: null }, { overviewRecoveredByDonationId: { isSet: false } }] }],
};

export type SiteNotificationFilter = "all" | "paid" | "failed" | "recurring" | "account";
export const isSiteNotificationFilter = (v: unknown): v is SiteNotificationFilter => v === "all" || v === "paid" || v === "failed" || v === "recurring" || v === "account";
const actionHas = (words: string[]) => ({ OR: words.map((w) => ({ action: { contains: w } })) });
/** What each filter keeps: null means that side is not asked at all. */
export function siteNotificationFilterWhere(filter: SiteNotificationFilter): { activity: Record<string, unknown> | null; payment: Record<string, unknown> | null } {
  if (filter === "paid") return { activity: null, payment: { status: "PAID" } };
  if (filter === "failed") return { activity: null, payment: { status: "FAILED" } };
  if (filter === "recurring") return { activity: actionHas(["SUBSCRIPTION", "RECURRING"]), payment: { subscriptionId: { not: null } } };
  if (filter === "account") return { activity: actionHas(["USER", "PROFILE", "REGISTER", "LOGIN"]), payment: null };
  return { activity: {}, payment: {} };
}

/** Stable across both collections, including events with the same timestamp. */
export function notificationTimeWhere(field: "createdAt" | "paidAt", source: "activity" | "payment", cutoff: Date, cursor: string | null): Record<string, unknown> {
  if (!cursor) return { [field]: { lte: cutoff } };
  const [prefix,id] = cursor.split(":");
  const sameTime = source === prefix ? { id: { lt: id } } : source < prefix ? {} : { id: { in: [] } };
  return { OR: [{ [field]: { lt: cutoff } }, { [field]: cutoff, ...sameTime }] };
}

export function siteActivityNotification(row: { id: string; createdAt: Date; action: string; messageAr: string; entityType: string | null; entityId: string | null }): SiteNotification {
  const kind = /SUBSCRIPTION|RECURRING/.test(row.action) ? "subscription" : /DONATION|PAYMENT|TRANSFER/.test(row.action) ? "payment" : /USER|PROFILE|REGISTER|LOGIN/.test(row.action) ? "account" : "site";
  const href = row.entityId && /^[a-f0-9]{24}$/i.test(row.entityId) ? row.entityType === "Donation" ? `/dashboard?donationId=${row.entityId}` : row.entityType === "Message" ? "/dashboard/inbox" : row.entityType === "SubscriptionServiceRequest" ? `/dashboard/monthly?requestId=${row.entityId}` : null : null;
  return { id: `activity:${row.id}`, at: row.createdAt.toISOString(), title: kind === "subscription" ? "نشاط تبرع دوري" : kind === "payment" ? "نشاط تبرع" : kind === "account" ? "نشاط حساب متبرع" : "حدث في الموقع", message: row.messageAr, kind, href };
}

export function sitePaymentNotification(row: { id: string; createdAt: Date; paidAt: Date | null; status: string; billingReason: string | null; subscriptionId: string | null; currency: string; totalAmount: number; donor?: { name: string | null } | null; items?: Array<{ campaign: { title: string | null } | null }>; waqfItems?: Array<{ unit: string; count: number }> }): SiteNotification {
  // Who and for what, not only how much.
  const who = row.donor?.name?.trim() || "", titles = [...new Set((row.items ?? []).map((i) => i.campaign?.title?.trim()).filter((t): t is string => Boolean(t)))];
  const waqfCount = (row.waqfItems ?? []).reduce((n, w) => n + w.count, 0);
  const waqf = waqfCount ? `وقف · ${waqfCount} ${(row.waqfItems ?? []).every((w) => w.unit === "METER") ? "متر" : "سهم"}` : "";
  const what = (titles.length > 1 ? `${titles[0]} +${titles.length - 1}` : titles[0] || "") || waqf;
  const paid = row.status === "PAID" && row.paidAt;
  const renewal = row.billingReason === "subscription_cycle";
  return { id: `payment:${row.id}`, at: (paid || row.createdAt).toISOString(), title: paid ? renewal ? "تجديد تبرع مؤكد" : "تبرع مؤكد" : row.status === "FAILED" ? "تعذّر إتمام التبرع" : "تبرع بانتظار التأكيد", message: [who, `${row.totalAmount.toFixed(2)} ${row.currency}`, what, row.subscriptionId ? "تبرع دوري" : ""].filter(Boolean).join(" · "), kind: "payment", href: `/dashboard?donationId=${row.id}` };
}
