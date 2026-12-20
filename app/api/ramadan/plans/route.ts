import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { prisma } from "@/lib/prisma";
import { albarakaConfig, albarakaRecurringConfig, isAlbarakaConfigured, isAlbarakaRecurringEnabled, isStoredCardExpired } from "@/lib/albaraka";
import { paymentPublicOrigin } from "@/lib/payment-public-origin";
import { isValidLocale } from "@/lib/locales";
import { mintDonationAccessToken } from "@/lib/donations/access-token";
import { clientKey, hit } from "@/lib/ai/concierge/rate-limit";
import { normalizeTimezone } from "@/lib/donations/recurring-schedule";
import { readRamadanSettings } from "@/lib/minbar/ramadan-settings-service";
import { buildRamadanPlan, type RamadanPlanInput } from "@/lib/donations/ramadan-plan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store, private" };
/** The card proof at signup, counted as a donation (owner, 2026-11-27). */
const RAMADAN_VERIFICATION_USD = 1;

/** Every donor-chosen field that changes what the plan actually does or costs. */
type RamadanSubmissionFields = {
  days: { day: number; amount: number }[];
  total: number;
  projectIds: string[];
  slot: unknown;
  intent: unknown;
  onBehalf: unknown;
  remind: unknown;
  timezone: unknown;
};

/**
 * A single comparable signature for everything the donor picked. Review, 2026-12-14: this guard
 * has grown twice already after automated reviews found fields it skipped (projectIds, then
 * slot/intent/onBehalf/remind/timezone)  comparing everything the donor can choose, once, in one
 * place, instead of adding one more missed field each time. Amounts are compared in cents to
 * avoid floating-point noise; projectIds order-independent.
 */
function ramadanSubmissionSignature(fields: RamadanSubmissionFields): string {
  const days = [...fields.days].map((d) => `${d.day}:${Math.round(d.amount * 100)}`).sort().join("|");
  const projectIds = [...fields.projectIds].sort().join("|");
  return JSON.stringify({
    days, projectIds, total: Math.round(fields.total * 100),
    slot: fields.slot, intent: fields.intent, onBehalf: fields.onBehalf ?? null, remind: Boolean(fields.remind), timezone: fields.timezone,
  });
}

/**
 * Whether a recently settled plan is the same submission the donor just confirmed again (a
 * double-tap or a retried request), as opposed to a genuinely different plan  possibly sharing
 * the same days/amounts/projects but a changed time slot, dedication or reminder  that happens
 * to have settled within the debounce window.
 */
function sameRamadanSubmission(storedScheduleRule: unknown, storedConsentSnapshot: unknown, submitted: RamadanSubmissionFields): boolean {
  const rule = storedScheduleRule as { days?: unknown; slot?: unknown; intent?: unknown; onBehalf?: unknown; remind?: unknown; projectIds?: unknown } | null;
  const snapshot = storedConsentSnapshot as { total?: unknown; timezone?: unknown } | null;
  if (!rule || !Array.isArray(rule.days) || !Array.isArray(rule.projectIds) || !snapshot) return false;
  const days = rule.days as { day?: unknown; amount?: unknown }[];
  if (days.some((d) => typeof d.day !== "number" || typeof d.amount !== "number")) return false;
  if ((rule.projectIds as unknown[]).some((id) => typeof id !== "string")) return false;
  if (typeof snapshot.total !== "number") return false;
  const stored: RamadanSubmissionFields = {
    days: days as { day: number; amount: number }[], total: snapshot.total, projectIds: rule.projectIds as string[],
    slot: rule.slot, intent: rule.intent, onBehalf: rule.onBehalf, remind: rule.remind, timezone: snapshot.timezone,
  };
  return ramadanSubmissionSignature(stored) === ramadanSubmissionSignature(submitted);
}

/**
 * The signed-in donor's own confirmed Ramadan plan, if any  so the page can show their real
 * total instead of the calendar's default pre-filled amounts (owner, 2026-12-11: a donor whose
 * real plan was $800 was seeing the page's $2,000 default). `lastBillingDate` is null until the
 * plan's 1 USD verification charge actually settles (see albaraka-settlement.ts), so a plan still
 * waiting on that never counts as "already scheduled" here.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ plan: null }, { headers: noStore });
  const sub = await prisma.subscription.findFirst({
    where: { donorId: session.user.id, frequency: "RAMADAN", status: "ACTIVE", lastBillingDate: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { id: true, nextBillingDate: true, consentSnapshot: true },
  });
  const count = await prisma.subscription.count({ where: { donorId: session.user.id, frequency: "RAMADAN", status: "ACTIVE", lastBillingDate: { not: null } } });
  const snapshot = sub?.consentSnapshot as { total?: number; days?: unknown[]; hijriYear?: number } | null | undefined;
  if (!sub || !snapshot || !Array.isArray(snapshot.days) || !snapshot.days.length) return NextResponse.json({ plan: null }, { headers: noStore });
  return NextResponse.json({ plan: {
    id: sub.id,
    total: typeof snapshot.total === "number" ? snapshot.total : 0,
    daysCount: snapshot.days.length,
    hijriYear: typeof snapshot.hijriYear === "number" ? snapshot.hijriYear : null,
    nextChargeAt: sub.nextBillingDate ? sub.nextBillingDate.toISOString() : null,
    count,
  } }, { headers: noStore });
}

/**
 * Creates a Ramadan plan and its first instalment: a 1 USD donation to the same projects, which
 * the page pays through /api/albaraka/3d/initiate (3D + Sale, the path a Friday plan's first
 * instalment uses). Settlement makes the plan live and keeps its first Ramadan day; the scheduler
 * charges only plans with that settled payment. Before the service is switched on, only
 * dashboard admins can create plans (staff testing).
 */
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore });
  const origin = paymentPublicOrigin(req.url);
  if (req.headers.get("origin") && req.headers.get("origin") !== origin) return NextResponse.json({ error: "INVALID_ORIGIN" }, { status: 403, headers: noStore });
  const limit = hit(clientKey(req.headers, `ramadan-plan:${session.user.id}`), 5, 15 * 60_000);
  if (!limit.ok) return NextResponse.json({ error: "TOO_MANY_ATTEMPTS" }, { status: 429, headers: { ...noStore, "Retry-After": String(limit.retryAfterSeconds) } });
  const body = await req.json().catch(() => null);
  if (!body || !/^[a-f0-9]{24}$/i.test(body.cardId || "") || !/^\d{3,4}$/.test(body.cvc || "") || body.consent !== true) return NextResponse.json({ error: "INVALID_CARD_AUTHORIZATION" }, { status: 400, headers: noStore });
  try {
    // Schedules whose 1 USD first payment was never completed are closed after an hour.
    await prisma.subscription.updateMany({ where: { frequency: "RAMADAN", status: "ACTIVE", createdAt: { lt: new Date(Date.now() - 3_600_000) }, lastBillingDate: null }, data: { status: "CANCELLED" } }).catch(() => {});
    const { settings } = await readRamadanSettings();
    const admin = (session.user as { role?: string }).role === "ADMIN";
    if (!settings.enabled && !admin) return NextResponse.json({ error: "RAMADAN_SCHEDULING_CLOSED" }, { status: 403, headers: noStore });
    /* A Ramadan plan is a recurring plan, so the "new recurring giving" switch
       closes it too. Without this the switch would be a half-truth: the basket
       would refuse a monthly plan while this page kept creating daily ones. */
    const channelRefusal = await import("@/lib/site-security/feature-switches")
      .then((m) => m.donationChannelRefusal(req, { paymentMethod: "CARD", recurring: true, signedIn: true }))
      .catch(() => null);
    if (channelRefusal) return channelRefusal;
    const blockRefusal = await import("@/lib/site-security/donor-block")
      .then((m) => m.donorBlockRefusal(req, { userId: session.user.id, email: session.user.email }))
      .catch(() => null);
    if (blockRefusal) return blockRefusal;
    const timezone = normalizeTimezone(body.timezone);
    const input: RamadanPlanInput = { days: body.days, slot: body.slot, timezone, lat: body.lat, lng: body.lng, projectIds: body.projectIds, intent: body.intent, onBehalf: body.onBehalf, remind: body.remind === true };
    const plan = buildRamadanPlan(input, settings, new Date());
    if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: 400, headers: noStore });
    const live = await prisma.campaign.count({ where: { id: { in: plan.rule.projectIds }, isActive: true } });
    if (live !== plan.rule.projectIds.length) return NextResponse.json({ error: "PROJECT_NOT_OFFERED" }, { status: 409, headers: noStore });
    if (!isAlbarakaConfigured(albarakaConfig()) || !isAlbarakaRecurringEnabled(albarakaRecurringConfig())) return NextResponse.json({ error: "BANK_AUTHENTICATION_UNAVAILABLE" }, { status: 503, headers: noStore });
    const card = await prisma.creditCard.findFirst({ where: { id: body.cardId, userId: session.user.id }, select: { id: true, expiryDate: true } });
    if (!card || isStoredCardExpired(card.expiryDate)) return NextResponse.json({ error: "CARD_UNAVAILABLE" }, { status: 400, headers: noStore });
    // A repeated confirmation never creates (and charges) a second schedule  this is the donor's
    // own submission settling moments ago, most likely a double-tap or a retried request, so the
    // client treats it as the same success rather than an error. Review, 2026-12-14 (claude[bot],
    // vercel[bot]): age alone used to qualify as "the same submission", so a donor who deliberately
    // confirmed a genuinely different plan (different days/amounts, then different projects, then
    // a different time slot/dedication/reminder) within 30 minutes of an earlier one settling got
    // this branch too, and the client showed success for a draft that was never saved. Now this
    // only fires when every donor-chosen field the recent plan actually saved matches this
    // submission; anything else falls through to the unconditional existingSettled stop below.
    const recent = await prisma.subscription.findFirst({ where: { donorId: session.user.id, frequency: "RAMADAN", status: "ACTIVE", lastBillingDate: { gt: new Date(0) }, createdAt: { gt: new Date(Date.now() - 1_800_000) } }, select: { id: true, scheduleRule: true, consentSnapshot: true } });
    if (recent && sameRamadanSubmission(recent.scheduleRule, recent.consentSnapshot, {
      days: plan.rule.days, total: plan.total, projectIds: plan.rule.projectIds,
      slot: plan.rule.slot, intent: plan.rule.intent, onBehalf: plan.rule.onBehalf, remind: plan.rule.remind, timezone,
    })) {
      return NextResponse.json({ error: "RAMADAN_PLAN_EXISTS", planId: recent.id }, { status: 409, headers: noStore });
    }
    // Owner, 2026-12-15: a donor may keep several Ramadan schedules (for different people,
    // projects or days), so a settled plan no longer blocks a new one. Only a repeat of the
    // very same submission moments ago (`recent` above) is refused, and a plan whose 1 USD proof
    // never settled is replaced by the new one in the transaction below.

    /* Owner decision (2026-11-27): the card is proven by a real 1 USD 3D payment now, counted as a
       donation to the same projects, exactly as a Friday plan proves its card with its first
       instalment. The plan then charges its chosen Ramadan days automatically. */
    const locale = isValidLocale(body.locale) ? body.locale : "ar", now = new Date();
    const ids = plan.rule.projectIds, cents = 100, share = Math.floor(cents / ids.length);
    const dollarLines = ids.map((campaignId, i) => ({ campaignId, amount: (i === ids.length - 1 ? cents - share * (ids.length - 1) : share) / 100 }));
    const consent = { version: 2, scope: "RAMADAN_SCHEDULE", hijriYear: plan.rule.hijriYear, days: plan.rule.days, slot: plan.rule.slot, timezone, total: plan.total, currency: "USD", projectIds: ids, intent: plan.rule.intent, onBehalf: plan.rule.onBehalf, locale, confirmedAt: now.toISOString(), verificationCharge: { amount: RAMADAN_VERIFICATION_USD, currency: "USD", countedAsDonation: true } };

    const created = await prisma.$transaction(async (tx) => {
      // An earlier Ramadan plan this donor never finished paying is replaced, not left behind.
      await tx.subscription.updateMany({ where: { donorId: session.user.id, frequency: "RAMADAN", status: "ACTIVE", lastBillingDate: null }, data: { status: "CANCELLED" } });
      const sub = await tx.subscription.create({ data: {
        status: "ACTIVE", amount: plan.first.amount, amountUSD: plan.first.amount, currency: "USD", teamSupport: 0, coverFees: false,
        paymentMethod: "CARD", donorId: session.user.id, frequency: "RAMADAN", timezone, provider: "ALBARAKA",
        scheduleRule: plan.rule as unknown as Prisma.InputJsonValue, consentSnapshot: consent as unknown as Prisma.InputJsonValue,
        nextBillingDate: plan.first.at, lastBillingDate: null,
        items: { create: plan.firstItems.map((i) => ({ campaignId: i.campaignId, amount: i.amount, amountUSD: i.amount })) },
      } });
      // The first instalment of the plan: 1 USD, paid through the ordinary Albaraka checkout path.
      const donation = await tx.donation.create({ data: {
        accessToken: mintDonationAccessToken(), amount: RAMADAN_VERIFICATION_USD, amountUSD: RAMADAN_VERIFICATION_USD, teamSupport: 0, coverFees: false, currency: "USD", fees: 0,
        totalAmount: RAMADAN_VERIFICATION_USD, status: "PAID", locale, donorId: session.user.id, subscriptionId: sub.id, paymentMethod: "CARD", provider: "ALBARAKA",
        providerRaw: { paymentRouting: { version: 1, gateway: "ALBARAKA" }, ramadanVerification: true } as Prisma.InputJsonValue, cardDetails: null,
        items: { create: dollarLines.map((l) => ({ campaignId: l.campaignId, amount: l.amount, amountUSD: l.amount })) },
      } });
      await tx.auditLog.create({ data: { actorId: session.user.id, actorRole: admin ? "ADMIN" : "DONOR", stream: "DONOR", action: "RAMADAN_PLAN_CREATED", entityType: "Subscription", entityId: sub.id,
        messageAr: `أنشأ المتبرع جدولة رمضان: ${plan.rule.days.length} يومًا بإجمالي ${plan.total} دولار؛ بانتظار دفعة التحقق (1 دولار)`,
        metadata: { days: plan.rule.days.length, total: plan.total, slot: plan.rule.slot, projects: ids.length, verificationDonationId: donation.id, beforeLaunch: !settings.enabled } as Prisma.InputJsonValue } });
      return { sub, donation };
    });
    return NextResponse.json({ planId: created.sub.id, donationId: created.donation.id, accessToken: created.donation.accessToken, verificationCharge: RAMADAN_VERIFICATION_USD, firstCharge: plan.first.at.toISOString(), total: plan.total }, { headers: noStore });
  } catch { return NextResponse.json({ error: "RAMADAN_PLAN_UNAVAILABLE" }, { status: 503, headers: noStore }); }
}
