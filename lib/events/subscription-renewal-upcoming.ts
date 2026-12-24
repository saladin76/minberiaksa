import { prisma } from "@/lib/prisma";
import { ACTIVATING_DONATION_WHERE } from "@/lib/donations/subscription-lifecycle";
import { writeAuditLog } from "@/lib/audit-log";
import { loadContextForSubscription } from "@/lib/templates/variables";
import { pickLocale } from "@/lib/templates/locale-resolver";
import { donorChannelEligibility } from "@/lib/communication/audience-service";
import { resolveTriggerSendConfig, sendTriggerMessage } from "./dispatch";
import { normalizeCooldownDays, normalizeLapseDays } from "./donation-lapsed";
import { DEFAULT_RENEWAL_COOLDOWN_DAYS, DEFAULT_RENEWAL_DAYS_BEFORE } from "./catalog";
import { DAY_MS, bump, dayWindow } from "./subscription-renewal-upcoming-policy";

/**
 * SUBSCRIPTION_RENEWAL_UPCOMING  "your donation renews soon" reminder.
 *
 * Why this exists: Clarity + dashboard review (2026-12-18) found that 55-63% of recurring-donation
 * renewal attempts fail, most with a bank "security decline" (the issuer treats a surprise automatic
 * charge as suspicious  see classifyRecurringDecline in lib/donations/recurring-schedule.ts). A
 * donor who expects the charge and whose card is still current is far less likely to have it
 * flagged, and one whose card changed gets a chance to fix it on their own via the profile page's
 * existing card-update flow (SubscriptionCardChange.tsx, /profile  اشتراكاتي) before the bank ever
 * sees a declined attempt.
 *
 * Like DONATION_LAPSED this is scheduled, not event-driven: evaluated daily by
 * /api/cron/subscription-renewal-reminders, scanning every ACTIVE subscription whose
 * `nextBillingDate` falls exactly `daysBefore` days from now (the trigger's `lapseDays` field,
 * reused here for a different meaning so no schema migration was needed  see EVENT_CATALOG in
 * lib/events/catalog.ts). `cooldownDays` (the trigger's existing second field) guards against
 * reminding the same subscription twice in close succession if its `nextBillingDate` barely moved
 * between two runs (a retried cycle, a manual nudge, a clock edge).
 *
 * Safety rules mirror donation-lapsed.ts:
 *   1. The trigger must exist and be `enabled`.
 *   2. Only ACTIVE subscriptions are considered (PAUSED/CANCELLED/PAYMENT_FAILED never get a
 *      "renewing soon" message  PAYMENT_FAILED already stopped retrying; it needs the donor to act,
 *      which is a different message the dashboard can send by hand via DonationManagementRequests).
 *   3. Marketing/consent eligibility via the same `donorChannelEligibility` rules.
 *   4. Idempotent via CommunicationDelivery (never resend inside `cooldownDays`).
 *   5. Bounded per run by `maxPerRun`.
 */

export const DEFAULT_MAX_PER_RUN = 200;

export type RenewalTriggerSummary = {
  triggerId: string;
  channel: string;
  templateId: string;
  daysBefore: number;
  cooldownDays: number;
  candidates: number;
  sent: number;
  skipped: number;
  failed: number;
  reasons: Record<string, number>;
};

export type RenewalRunSummary = {
  ok: boolean;
  triggers: number;
  subscriptionsScanned: number;
  sent: number;
  skipped: number;
  failed: number;
  truncated: boolean;
  dryRun: boolean;
  byTrigger: RenewalTriggerSummary[];
};

export async function runSubscriptionRenewalReminders(
  opts: { max?: number; dryRun?: boolean; now?: Date; actorRole?: string } = {}
): Promise<RenewalRunSummary> {
  const now = opts.now ?? new Date();
  const dryRun = opts.dryRun === true;
  const maxPerRun = Math.min(Math.max(opts.max ?? DEFAULT_MAX_PER_RUN, 1), 1000);
  const summary: RenewalRunSummary = { ok: true, triggers: 0, subscriptionsScanned: 0, sent: 0, skipped: 0, failed: 0, truncated: false, dryRun, byTrigger: [] };

  if (!process.env.DATABASE_URL) return { ...summary, ok: false };

  const triggers = await prisma.messageTrigger.findMany({ where: { event: "SUBSCRIPTION_RENEWAL_UPCOMING", enabled: true }, orderBy: { createdAt: "asc" } });
  summary.triggers = triggers.length;
  if (!triggers.length) return summary;

  const config = await resolveTriggerSendConfig();
  let budget = maxPerRun;

  for (const trigger of triggers) {
    // Reuses DONATION_LAPSED's two timing fields with a different meaning for this event: `lapseDays`
    // is "remind this many days before the charge" and `cooldownDays` is the minimum gap between two
    // reminders for the same subscription. Same bounds (1..3650) are a sane fit for both.
    const daysBefore = normalizeLapseDays(trigger.lapseDays ?? DEFAULT_RENEWAL_DAYS_BEFORE);
    const cooldownDays = normalizeCooldownDays(trigger.cooldownDays ?? DEFAULT_RENEWAL_COOLDOWN_DAYS);
    const channel = trigger.channel === "WHATSAPP" ? "WHATSAPP" : trigger.channel === "SMS" ? "SMS" : "EMAIL";
    const row: RenewalTriggerSummary = { triggerId: trigger.id, channel, templateId: trigger.templateId, daysBefore, cooldownDays, candidates: 0, sent: 0, skipped: 0, failed: 0, reasons: {} };
    summary.byTrigger.push(row);

    const { start, end } = dayWindow(now, daysBefore);
    const subscriptions = await prisma.subscription.findMany({
      // Only plans with a confirmed payment: one abandoned on the bank's page is never charged.
      where: { status: "ACTIVE", nextBillingDate: { gte: start, lt: end }, donations: { some: ACTIVATING_DONATION_WHERE } },
      select: { id: true, donorId: true },
    });
    row.candidates = subscriptions.length;
    summary.subscriptionsScanned += subscriptions.length;
    if (!subscriptions.length) continue;

    const donorIdsInBatch = subscriptions.slice(0, budget * 10 + 100).map((s) => s.donorId);

    // Idempotency: CommunicationDelivery has no subscription column, only `recipientUserId`, so the
    // cooldown is keyed on the donor. A donor with two ACTIVE plans both due in the same window is
    // rare and, worst case, only gets one of the two reminders that day  harmless, and still better
    // than the no-reminder status quo this feature replaces.
    // No .catch() here, deliberately: a failed lookup must NOT be treated as "nobody was reminded
    // recently"  that would let a retried run resend inside the cooldown window. Let it throw and
    // abort this run (matches donation-lapsed.ts, which does the same for the same reason).
    const cooldownCutoff = new Date(now.getTime() - cooldownDays * DAY_MS);
    const priorDeliveries = await prisma.communicationDelivery.findMany({
      where: {
        templateId: trigger.templateId,
        origin: "TRIGGER",
        recipientUserId: { in: donorIdsInBatch },
        createdAt: { gte: cooldownCutoff },
      },
      select: { recipientUserId: true },
    });
    const remindedRecently = new Set(priorDeliveries.map((d) => d.recipientUserId).filter(Boolean) as string[]);

    const eligibleSubs = subscriptions.filter((s) => {
      if (remindedRecently.has(s.donorId)) {
        row.skipped += 1;
        summary.skipped += 1;
        bump(row.reasons, "ALREADY_REMINDED_IN_COOLDOWN");
        return false;
      }
      return true;
    });
    if (!eligibleSubs.length) continue;

    const batch = eligibleSubs.slice(0, Math.max(budget, 0));
    if (eligibleSubs.length > batch.length) summary.truncated = true;
    if (!batch.length) continue;

    const donors = await prisma.user.findMany({
      where: { id: { in: batch.map((s) => s.donorId) } },
      select: { id: true, email: true, phone: true, emailNotifications: true, smsNotifications: true },
    });
    const donorById = new Map(donors.map((d) => [d.id, d]));

    const profiles = await prisma.donorCommunicationProfile.findMany({
      where: { userId: { in: batch.map((s) => s.donorId) } },
      select: { userId: true, emailOptIn: true, smsOptIn: true, doNotContact: true, consentSource: true },
    });
    const profileById = new Map(profiles.map((p) => [p.userId, p]));

    for (const sub of batch) {
      if (budget <= 0) { summary.truncated = true; break; }
      const donor = donorById.get(sub.donorId);
      if (!donor) { row.skipped += 1; summary.skipped += 1; bump(row.reasons, "DONOR_NOT_FOUND"); continue; }

      // A renewal reminder is transactional/utility, not marketing, but still respects the donor's
      // own channel preferences and any stop-communication request  same eligibility check as every
      // other trigger.
      const eligibility = donorChannelEligibility(
        { email: donor.email, phone: donor.phone, emailNotifications: donor.emailNotifications, smsNotifications: donor.smsNotifications },
        channel,
        profileById.get(sub.donorId) ?? null
      );
      if (eligibility !== "ELIGIBLE") {
        row.skipped += 1;
        summary.skipped += 1;
        bump(row.reasons, eligibility === "NEEDS_REVIEW" ? "NEEDS_CONSENT_REVIEW" : "NOT_ELIGIBLE");
        continue;
      }

      if (dryRun) { row.sent += 1; summary.sent += 1; bump(row.reasons, "WOULD_SEND"); budget -= 1; continue; }

      try {
        const ctx = await loadContextForSubscription(sub.id, sub.donorId);
        if (!ctx) { row.skipped += 1; summary.skipped += 1; bump(row.reasons, "NO_CONTEXT"); continue; }
        const locale = pickLocale({ override: null, recipientLang: ctx.user.preferredLang });
        // Must match what preflightTrigger() validated when this trigger was enabled: it checks
        // TRANSACTIONAL routing for every event except DONATION_LAPSED (which uses MARKETING). A
        // mismatch here would mean an activated trigger silently can't actually deliver.
        const result = await sendTriggerMessage(trigger, ctx, { event: "SUBSCRIPTION_RENEWAL_UPCOMING", locale, config, purpose: "TRANSACTIONAL" });
        if (!result) { row.skipped += 1; summary.skipped += 1; bump(row.reasons, "TEMPLATE_MISSING"); continue; }
        if (result.outcome === "SENT") { row.sent += 1; summary.sent += 1; bump(row.reasons, "SENT"); }
        else if (result.outcome === "FAILED") { row.failed += 1; summary.failed += 1; bump(row.reasons, result.reason ?? "FAILED"); }
        else { row.skipped += 1; summary.skipped += 1; bump(row.reasons, result.reason ?? "SKIPPED"); }
      } catch {
        row.failed += 1;
        summary.failed += 1;
        bump(row.reasons, "SEND_THREW");
      }
      budget -= 1;
    }
  }

  await writeAuditLog({
    actorRole: opts.actorRole ?? "SYSTEM",
    action: dryRun ? "SUBSCRIPTION_RENEWAL_REMINDERS_PREVIEW" : "SUBSCRIPTION_RENEWAL_REMINDERS_RUN",
    messageAr: dryRun
      ? `معاينة تذكير التجديد  ${summary.sent} مرشّح للإرسال، ${summary.skipped} تخطّي`
      : `تذكير تجديد الاشتراك  ${summary.sent} أُرسل، ${summary.skipped} تخطّي${summary.failed ? `، ${summary.failed} فشل` : ""}`,
    messageEn: dryRun
      ? `Renewal reminder preview  ${summary.sent} would send, ${summary.skipped} skipped`
      : `Subscription renewal reminders  sent ${summary.sent}, skipped ${summary.skipped}, failed ${summary.failed}`,
    entityType: "MessageTrigger",
    metadata: { ...summary, externalCall: !dryRun && summary.sent > 0 },
    stream: "TEAM",
  }).catch(() => {});

  return summary;
}
