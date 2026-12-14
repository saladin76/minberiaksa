import { nextConsentSource } from "@/lib/communication/consent-source";
import { prisma } from "@/lib/prisma";
import { writeAuditLog } from "@/lib/audit-log";
import { DEFAULT_LOCALE, isValidLocale } from "@/lib/locales";
import { localeForCountry } from "@/lib/geo/country-to-locale";
import type { DonorCommunicationProfile } from "@prisma/client";

type Actor = { actorId?: string | null; actorName?: string | null; actorRole?: string | null } | null;

/**
 * DonorCommunicationProfileService  the unified per-donor communication profile.
 *
 * Compatibility, not replacement: consent is derived from the existing User fields
 * (`preferredLang`, `emailNotifications`, `smsNotifications`) plus donation signals.
 * WhatsApp's legacy `whatsappOptIn` preference is retained for reporting and admin
 * records. It is not a send gate; WhatsApp sends are suppressed for explicit STOP requests.
 *
 * This package provides the profile upsert only. It does NOT auto-run on paid donation
 * (that wiring into the donation flow is a later, separate step)  the donation flow is
 * untouched here.
 */

/** Resolve the donor's locale: preferredLang → donation locale → country-to-locale → default. */
function resolvePreferredLocale(
  preferredLang: string | null,
  donationLocale: string | null,
  countryCode: string | null
): string {
  if (preferredLang && isValidLocale(preferredLang)) return preferredLang;
  if (donationLocale && isValidLocale(donationLocale)) return donationLocale;
  const byCountry = localeForCountry(countryCode ?? null);
  return byCountry ?? DEFAULT_LOCALE;
}

export async function getProfile(userId: string): Promise<DonorCommunicationProfile | null> {
  if (!process.env.DATABASE_URL) return null;
  try {
    return await prisma.donorCommunicationProfile.findUnique({ where: { userId } });
  } catch (error) {
    console.error("getProfile failed", error);
    return null;
  }
}

/** Create only MISSING profiles from legacy flags. Existing profile consent is never overwritten. */
export async function ensureProfilesForUsers(userIds: string[]): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return;
  const existing = await prisma.donorCommunicationProfile.findMany({ where: { userId: { in: ids } }, select: { userId: true } }).catch(() => []);
  const have = new Set(existing.map((row) => row.userId));
  const missing = ids.filter((id) => !have.has(id));
  if (!missing.length) return;
  const users = await prisma.user.findMany({
    where: { id: { in: missing }, role: "DONOR" },
    select: { id: true, email: true, phone: true, countryCode: true, preferredLang: true, emailNotifications: true, smsNotifications: true },
  }).catch(() => []);
  const now = new Date();
  const rows = users.map((user) => ({
    userId: user.id,
    preferredLocale: resolvePreferredLocale(user.preferredLang, null, user.countryCode),
    countryCode: user.countryCode ?? null,
    phone: user.phone ?? null,
    email: user.email ?? null,
    emailOptIn: Boolean(user.email) && user.emailNotifications !== false,
    smsOptIn: Boolean(user.phone) && user.smsNotifications !== false,
    whatsappOptIn: false,
    consentSource: "legacy-profile-bootstrap",
    lastConsentAt: now,
  }));

  // Read paths can request thousands of candidates at once. Creating profiles one-by-one made
  // audience selection scale linearly with network round trips and could hit Vercel's 300s limit.
  // Use bounded createMany batches; if a concurrent request wins a unique userId race, fall back
  // only for that batch so existing consent is never overwritten.
  const BATCH = 250;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    try {
      await prisma.donorCommunicationProfile.createMany({ data: batch });
    } catch {
      await Promise.all(
        batch.map((data) =>
          prisma.donorCommunicationProfile.create({ data }).catch(() => undefined)
        ),
      );
    }
  }
}

export type ProfileSyncResult =
  | { ok: true; data: DonorCommunicationProfile }
  | { ok: false; status: number; error: string };

/**
 * Create or refresh a donor's communication profile from the current User row + donation
 * signals. Safe to call repeatedly. No sending, no external calls.
 */
export async function upsertProfileForUser(
  userId: string,
  opts?: { donationLocale?: string | null; confirmedPaidDonation?: boolean }
): Promise<ProfileSyncResult> {
  if (!process.env.DATABASE_URL) return { ok: false, status: 503, error: "DATABASE_URL is not configured." };
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        phone: true,
        countryCode: true,
        preferredLang: true,
        emailNotifications: true,
        smsNotifications: true,
      },
    });
    if (!user) return { ok: false, status: 404, error: "User not found." };

    const [paidCount, lastPaid] = await Promise.all([
      prisma.donation.count({ where: { donorId: userId, status: "PAID" } }),
      prisma.donation.findFirst({
        where: { donorId: userId, status: "PAID", paidAt: { not: null } },
        orderBy: { paidAt: "desc" },
        select: { paidAt: true },
      }),
    ]);

    const preferredLocale = resolvePreferredLocale(user.preferredLang, opts?.donationLocale ?? null, user.countryCode);
    const existing = await prisma.donorCommunicationProfile.findUnique({
      where: { userId },
      select: { id: true, whatsappOptIn: true, emailOptIn: true, smsOptIn: true, doNotContact: true, consentSource: true },
    });

    // Business decision (2026-12-10): a provider-reported complaint or hard bounce
    // (NOT an explicit donor unsubscribe, which stays permanent) is cleared the
    // moment this donor is confirmed PAID again  this call runs on every paid
    // donation, including the one whose receipt is about to go out to the same
    // address, so "they can receive an automatic message again" and "they are
    // marketing-eligible again" become the same event. An admin-set doNotContact
    // is never touched here: setProfileConsent always stamps its own
    // consentSource ("dashboard" by default), so it never matches these two
    // automatic markers and this reset can never undo a deliberate admin action.
    //
    // upsertProfileForUser is also called from routine, non-donation paths  an
    // admin editing a donor's profile fields, or staff opening smart-send  to
    // keep the profile's own name/phone/locale/count columns in sync. Those calls
    // must never reactivate a suppressed donor on their own; only the donation-paid
    // dispatcher passes confirmedPaidDonation: true, since only it represents the
    // event the policy actually names.
    const resettableSuppression = opts?.confirmedPaidDonation === true &&
      (existing?.consentSource === "elastic-email:complaint" || existing?.consentSource === "elastic-email:hard-bounce");
    const reactivation = resettableSuppression
      ? { emailOptIn: true, doNotContact: false, consentSource: "donation-reactivated", lastConsentAt: new Date() }
      : {};

    const profileData = {
      preferredLocale,
      countryCode: user.countryCode ?? null,
      phone: user.phone ?? null,
      email: user.email ?? null,
      lastDonationAt: lastPaid?.paidAt ?? null,
      totalDonations: paidCount,
      ...reactivation,
    };

    const row = existing
      ? await prisma.donorCommunicationProfile.update({
          where: { userId },
          data: profileData,
        })
      : await prisma.donorCommunicationProfile.create({
          data: {
            userId,
            ...profileData,
            emailOptIn: user.email ? user.emailNotifications !== false : false,
            smsOptIn: user.phone ? user.smsNotifications !== false : false,
            whatsappOptIn: false,
          },
        });

    if (resettableSuppression && user.email) {
      // The real send-time gate (emailSuppressionDecision) reads this global,
      // email-keyed list, independent of the profile row above  both must be
      // cleared or the next campaign would still silently drop this address.
      // An UNSUBSCRIBE-reason row is never matched by this filter, so it is
      // never touched here.
      await prisma.emailSuppression
        .deleteMany({ where: { email: user.email.trim().toLowerCase(), reason: { in: ["HARD_BOUNCE", "COMPLAINT"] } } })
        .catch((error) => {
          console.error("upsertProfileForUser: clearing email suppression failed", { userId, error });
        });
    }
    return { ok: true, data: row };
  } catch (error) {
    console.error("upsertProfileForUser failed", error);
    return { ok: false, status: 500, error: "Failed to sync communication profile." };
  }
}

export type ProfileListFilter = { locale?: string; take?: number };

/** Read-only list of donor communication profiles (backs the preferences page). */
export async function listProfiles(filter: ProfileListFilter = {}): Promise<DonorCommunicationProfile[]> {
  if (!process.env.DATABASE_URL) return [];
  try {
    return await prisma.donorCommunicationProfile.findMany({
      where: filter.locale ? { preferredLocale: filter.locale } : undefined,
      orderBy: { lastDonationAt: "desc" },
      take: Math.min(filter.take ?? 100, 500),
    });
  } catch (error) {
    console.error("listProfiles failed", error);
    return [];
  }
}

export type ConsentPatch = {
  whatsappOptIn?: boolean;
  emailOptIn?: boolean;
  smsOptIn?: boolean;
  doNotContact?: boolean;
  consentSource?: string | null;
};

/**
 * Update a donor's consent flags (the human-confirmed opt-in action). Requires an existing
 * profile. Stamps `lastConsentAt` and audits the change. No sending.
 */
export async function setProfileConsent(userId: string, patch: ConsentPatch, actor?: Actor): Promise<ProfileSyncResult> {
  if (!process.env.DATABASE_URL) return { ok: false, status: 503, error: "DATABASE_URL is not configured." };
  try {
    const existing = await prisma.donorCommunicationProfile.findUnique({ where: { userId }, select: { id: true, consentSource: true } });
    if (!existing) return { ok: false, status: 404, error: "Communication profile not found for this donor." };
    const row = await prisma.donorCommunicationProfile.update({
      where: { userId },
      data: {
        whatsappOptIn: patch.whatsappOptIn,
        emailOptIn: patch.emailOptIn,
        smsOptIn: patch.smsOptIn,
        doNotContact: patch.doNotContact,
        // A WhatsApp STOP is kept unless this update is an explicit WhatsApp re-opt-in.
        consentSource: nextConsentSource(existing.consentSource, patch),
        lastConsentAt: new Date(),
      },
    });
    await writeAuditLog({
      actorId: actor?.actorId ?? undefined,
      actorName: actor?.actorName ?? undefined,
      actorRole: actor?.actorRole ?? "ADMIN",
      action: "communication.profile.consent",
      messageAr: "تم تحديث تفضيلات تواصل متبرع",
      messageEn: "Donor communication consent updated",
      entityType: "DonorCommunicationProfile",
      entityId: row.id,
      metadata: { ...patch, externalCall: false },
      stream: "TEAM",
    });
    return { ok: true, data: row };
  } catch (error) {
    console.error("setProfileConsent failed", error);
    return { ok: false, status: 500, error: "Failed to update consent." };
  }
}

/** Stamp the last time we communicated with a donor on a channel (called by the sender later). */
export async function touchProfileCommunication(
  userId: string,
  channel: "WHATSAPP" | "EMAIL" | "SMS"
): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  const now = new Date();
  const channelField =
    channel === "WHATSAPP" ? { lastWhatsappAt: now } : channel === "EMAIL" ? { lastEmailAt: now } : { lastSmsAt: now };
  try {
    await prisma.donorCommunicationProfile.updateMany({
      where: { userId },
      data: { lastCommunicationAt: now, ...channelField },
    });
  } catch (error) {
    console.error("touchProfileCommunication failed", error);
  }
}
