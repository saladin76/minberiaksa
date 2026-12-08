import { subscriptionLifecycleWhere } from "@/lib/donations/subscription-lifecycle";
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from "@/lib/prisma";
import { getServerSession } from 'next-auth';
import type { Session } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]/options';
import {
  isDashboardRoutePermissionKey,
  sanitizeDashboardPermissions,
  userCanViewUserProfilesInDashboard,
  userCanViewTeamProfilesInDashboard,
} from '@/lib/dashboard/permissions';
import { requireAdminSession, isRevenueDashboardUser } from '@/lib/dashboard/api-auth';
import { donationListSafeFields } from "@/lib/dashboard/donation-list-privacy";
import { writeAuditLog } from '@/lib/audit-log';
import { getBadgeIdsByUser } from '@/lib/badge-criteria';
import { PAID_DONATION_FILTER } from '@/lib/dashboard/donation-usd-revenue';
import { setProfileConsent, upsertProfileForUser } from '@/lib/communication/donor-communication-profile-service';

import { donorAccountStatus } from "@/lib/dashboard/donor-account";
import { loadDonationFinancialSummaries } from "@/lib/dashboard/donation-financial-summary";

function roleLabelAr(r: string) {
  if (r === 'ADMIN') return 'مدير';
  if (r === 'STAFF') return 'طاقم';
  return 'متبرع';
}

// GET /api/users/[id] - Get user by ID
/** A team member's file is read by that person, an admin, or whoever manages the team; a donor's by anyone on the donors desk. */
function canViewTarget(session: Session, target: { id: string; role: string }): boolean {
  const viewer = session.user;
  if (!viewer) return false;
  if (target.role === 'DONOR' || viewer.id === target.id || viewer.role === 'ADMIN') return true;
  return userCanViewTeamProfilesInDashboard(viewer);
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const canViewOthers =
      session.user.role === 'ADMIN' ||
      userCanViewUserProfilesInDashboard(session.user);
    if (!canViewOthers && session.user.id !== id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // The donor file's header needs the person and three figures, not every donation three times over:
    // `summary=1` answers with exactly that (a busy donor's full answer was 1.3 MB and 5 s, 2026-12-08).
    if (request.nextUrl?.searchParams.get('summary') === '1') {
      const found = await prisma.user.findUnique({ where: { id }, include: { _count: { select: { accounts: true } } } });
      if (!found) return NextResponse.json({ error: 'User not found' }, { status: 404 });
      const { password: summaryPassword, ...person } = found;
      if (!canViewTarget(session, person)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      const [totals, firstPaid, lastPaid, badges] = await Promise.all([
        prisma.donation.groupBy({ by: ['donorId'], where: { donorId: id, ...PAID_DONATION_FILTER }, _sum: { totalAmount: true, amountUSD: true }, _count: { id: true } }),
        prisma.donation.findFirst({ where: { donorId: id, ...PAID_DONATION_FILTER }, orderBy: { paidAt: 'asc' }, select: { paidAt: true } }),
        prisma.donation.findFirst({ where: { donorId: id, ...PAID_DONATION_FILTER }, orderBy: { paidAt: 'desc' }, select: { paidAt: true } }),
        prisma.badge.findMany({ select: { id: true, criteria: true }, orderBy: { order: 'asc' } }),
      ]);
      const badgeIds = badges.length > 0 ? (await getBadgeIdsByUser([id], badges)).get(id) ?? [] : [];
      return NextResponse.json({
        user: {
          ...person,
          hasPassword: Boolean(summaryPassword),
          accountStatus: donorAccountStatus(found),
          donations: [],
          totalDonationsCount: totals[0]?._count.id ?? 0,
          totalDonatedAmount: totals[0]?._sum.totalAmount ?? 0,
          totalDonatedAmountUSD: totals[0]?._sum.amountUSD ?? 0,
          firstDonationAt: firstPaid?.paidAt ?? null,
          lastDonationAt: lastPaid?.paidAt ?? null,
          badgeIds,
        },
      }, { headers: { 'Cache-Control': 'private, no-store' } });
    }

    const user = await prisma.user.findUnique({
      where: { id },
      include: {
        donations: {
          omit: {
            accessToken: true, cardDetails: true, providerRaw: true,
            originalDonorId: true, providerAuthCode: true, providerHostRefNum: true,
            paypalOrderId: true, paypalCaptureId: true,
            bankOperations: true, bankOperationLock: true, bankOperationsRevision: true, bankLastInquiry: true,
            reconciliationLeaseToken: true, reconciliationLeaseUntil: true,
            reconciliationNextAt: true, reconciliationCheckedAt: true,
          },
          include: {
            subscription: {
              select: {
                id: true,
                status: true,
                provider: true,
                frequency: true,
                amount: true,
                currency: true,
                nextBillingDate: true,
              },
            },
            items: {
              include: {
                campaign: {
                  select: {
                    title: true,
                    images: true,
                  },
                },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
        _count: { select: { donations: true, accounts: true } },
      },
    });

    if (!user) {
      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      );
    }
    if (!canViewTarget(session, user)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const financialSummaries = await loadDonationFinancialSummaries(prisma, user.donations.filter(d => d.provider === 'ALBARAKA' || d.provider === 'PAYFOR').map(d => d.id));
    const oneTimeDonations = user.donations.filter((d) => d.subscriptionId == null);
    const monthlyDonations = user.donations.filter((d) => d.subscriptionId != null);

    const withType = (d: typeof user.donations[0], type: 'ONE_TIME' | 'MONTHLY') => {
      const sub = d.subscription;
      return {
        ...donationListSafeFields(d, { revenueAuthorized: isRevenueDashboardUser(session) }),
        type,
        /** Donation charge status (PAID / FAILED)  unchanged for revenue totals */
        paymentStatus: d.status,
        financialSummary: financialSummaries.get(d.id) ?? null,
        status: type === 'MONTHLY' ? (sub?.status ?? null) : d.status,
        /** The plan's cadence  DAILY | FRIDAY | MONTHLY. `type` stays "MONTHLY" for every plan: it means "recurring" to every consumer. */
        frequency: type === 'MONTHLY' ? (sub?.frequency ?? 'MONTHLY') : null,
        nextBillingDate: type === 'MONTHLY' ? (sub?.nextBillingDate ?? null) : null,
        planAmount: type === 'MONTHLY' ? (sub?.amount ?? null) : null,
        subscriptionProvider: type === 'MONTHLY' ? (sub?.provider ?? null) : null,
      };
    };

    const donationsForUser = [
      ...oneTimeDonations.map((d) => withType(d, 'ONE_TIME')),
      ...monthlyDonations.map((d) => withType(d, 'MONTHLY')),
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const [totalsRows, allBadges, activeSubs] = await Promise.all([
      prisma.donation.groupBy({
        by: ['donorId'],
        // Successful donations only: PAID *and* settled. A PAID row with no paidAt is
        // an abandoned or still-unconfirmed checkout, not money received.
        where: { donorId: id, ...PAID_DONATION_FILTER },
        _sum: { totalAmount: true, amountUSD: true },
        _max: { createdAt: true },
        _count: { id: true },
      }),
      prisma.badge.findMany({
        select: { id: true, criteria: true },
        orderBy: { order: 'asc' },
      }),
      prisma.subscription.findMany({
        // Recurring plans only: a Ramadan schedule is not counted among them nor in the monthly figure.
        where: { donorId: id, AND: [subscriptionLifecycleWhere("ACTIVE"), { NOT: { frequency: "RAMADAN" } }] },
        select: { id: true, amountUSD: true, amount: true, currency: true },
      }),
    ]);
    const t = totalsRows[0];
    const badgeIdsByUser =
      allBadges.length > 0 ? await getBadgeIdsByUser([id], allBadges) : new Map<string, string[]>();

    // Currently-active monthly recurring revenue from this donor (USD).
    // Falls back to local-currency amount only when amountUSD wasn't captured
    // at subscription create time.
    const currentMonthlyMrrUSD = activeSubs.reduce(
      (sum, s) => sum + (s.amountUSD ?? s.amount ?? 0),
      0
    );

    // Distinct supported campaigns. Subscription donations count even without
    // paidAt  they're treated as ناجح across dashboards/UI.
    const supportedCampaignIds = new Set<string>();
    for (const donation of user.donations) {
      if (donation.status !== 'PAID') continue;
      if (donation.paidAt == null && donation.subscriptionId == null) continue;
      for (const item of donation.items) supportedCampaignIds.add(item.campaignId);
    }

    // Consecutive-month streak: count back from the current month, breaking
    // as soon as we hit a month with no paid donation. Caps at 24 so a very
    // long-tail donor doesn't blow up the loop.
    const paidMonthKeys = new Set(
      user.donations
        // Settlement-only, matching PAID_DONATION_FILTER: an unsettled subscription row
        // must not mark a month as "donated in" on the donor's streak.
        .filter((d) => d.status === 'PAID' && d.paidAt != null)
        .map((d) => {
          const dt = d.paidAt ?? d.createdAt;
          return `${dt.getUTCFullYear()}-${dt.getUTCMonth()}`;
        })
    );
    let streakMonths = 0;
    const cursor = new Date();
    cursor.setUTCDate(1);
    for (let i = 0; i < 24; i++) {
      const key = `${cursor.getUTCFullYear()}-${cursor.getUTCMonth()}`;
      if (paidMonthKeys.has(key)) {
        streakMonths += 1;
        cursor.setUTCMonth(cursor.getUTCMonth() - 1);
      } else {
        break;
      }
    }

    const profileCard = {
      totalDonationsCount: t?._count.id ?? 0,
      totalDonatedAmount: t?._sum.totalAmount ?? 0,
      totalDonatedAmountUSD: t?._sum.amountUSD ?? 0,
      lastDonationAt: t?._max.createdAt ?? null,
      badgeIds: badgeIdsByUser.get(id) ?? [],
      currentMonthlyMrrUSD,
      activeSubscriptionsCount: activeSubs.length,
      supportedCampaignsCount: supportedCampaignIds.size,
      streakMonths,
    };

    // Don't leak the password hash to the client. The profile UI only needs
    // a boolean to know whether to show the "current password" field.
    const { password: _omitPwd, ...userWithoutPwd } = user;
    void _omitPwd;
    const safeUser = {
      ...userWithoutPwd,
      hasPassword: Boolean(user.password),
      accountStatus: donorAccountStatus(user),
      donations: donationsForUser,
      ...profileCard,
    };

    return NextResponse.json({
      user: safeUser,
      oneTimeDonations: oneTimeDonations.map((d) => withType(d, 'ONE_TIME')),
      monthlyDonations: monthlyDonations.map((d) => withType(d, 'MONTHLY')),
    });
  } catch (error) {
    console.error('Error fetching user:', error);
    return NextResponse.json(
      { error: 'Failed to fetch user' },
      { status: 500 }
    );
  }
}

// PUT /api/users/[id] - Update user
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const {
      name,
      email,
      country,
      countryCode,
      countryName,
      region,
      city,
      phone,
      birthdate,
      gender,
      image,
      emailNotifications,
      smsNotifications,
      profileCompletionSeen,
      role,
      preferredLang,
      dashboardPermissions: rawDashboardPermissions,
      clarityId: rawClarityId,
    } = body;

    if (role !== undefined && !["ADMIN", "STAFF", "DONOR"].includes(role)) return NextResponse.json({ error: "INVALID_ROLE" }, { status: 400 });
    const isSelf = session.user.id === id;
    const wantsAuthorityChange =
      role !== undefined || rawDashboardPermissions !== undefined;
    const wantsClarityIdChange = rawClarityId !== undefined;

    const existing = await prisma.user.findUnique({
      where: { id },
      select: {
        role: true,
        dashboardPermissions: true,
        updatedAt: true,
        name: true,
        email: true,
        registeredAt: true,
        emailVerified: true,
      },
    });
    if (!existing) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const isAdmin = session.user.role === 'ADMIN';

    // Established login addresses change only after proving the new address.
    // Editing checkout/profile contact data cannot silently replace a credential.
    if (email !== undefined && email !== existing.email && existing.role === "DONOR" && (isSelf || existing.registeredAt || existing.emailVerified)) {
      return NextResponse.json({ error: "VERIFY_EMAIL_IN_LINKED_IDENTITIES" }, { status: 409 });
    }

    if (!isSelf && !isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (wantsAuthorityChange && !isAdmin) {
      return NextResponse.json(
        { error: 'Only admins can change roles or dashboard access' },
        { status: 403 }
      );
    }

    // Clarity ID is an internal session-replay identifier the admin attaches
    // to a donor. The donor themselves must never edit it.
    if (wantsClarityIdChange && !isAdmin) {
      return NextResponse.json(
        { error: 'Only admins can set the Clarity ID' },
        { status: 403 }
      );
    }

    let nextClarityId: string | null | undefined;
    if (wantsClarityIdChange) {
      if (rawClarityId === null || rawClarityId === '') {
        nextClarityId = null;
      } else if (typeof rawClarityId === 'string') {
        const trimmed = rawClarityId.trim();
        if (trimmed.length === 0) {
          nextClarityId = null;
        } else if (trimmed.length > 200) {
          return NextResponse.json(
            { error: 'clarityId is too long (max 200 chars)' },
            { status: 400 }
          );
        } else {
          nextClarityId = trimmed;
        }
      } else {
        return NextResponse.json(
          { error: 'clarityId must be a string' },
          { status: 400 }
        );
      }
    }

    if (email) {
      const existingUser = await prisma.user.findFirst({
        where: {
          email,
          NOT: {
            id,
          },
        },
      });

      if (existingUser) {
        return NextResponse.json(
          { error: 'EMAIL_EXISTS' },
          { status: 409 }
        );
      }
    }

    if (isSelf && wantsAuthorityChange) return NextResponse.json({ error: "لا يمكنك تعديل دورك أو صلاحياتك من هذه الواجهة." }, { status: 409 });
    if (existing.email?.endsWith("@deleted.invalid")) return NextResponse.json({ error: "ACCOUNT_CLOSED" }, { status: 410 });
    if (body.updatedAt !== undefined && (typeof body.updatedAt !== "string" || new Date(body.updatedAt).getTime() !== existing.updatedAt.getTime())) return NextResponse.json({ error: "PROFILE_CONFLICT" }, { status: 409 });
    let nextDashboardPermissions: string[] | undefined;

    if (
      isAdmin &&
      (role !== undefined || rawDashboardPermissions !== undefined)
    ) {
      const effectiveRole = role ?? existing.role;

      if (role !== undefined) {
        if (role === 'STAFF') {
          nextDashboardPermissions =
            rawDashboardPermissions !== undefined
              ? sanitizeDashboardPermissions(rawDashboardPermissions)
              : (existing.dashboardPermissions ?? []);
          if (!nextDashboardPermissions.some(isDashboardRoutePermissionKey)) {
            return NextResponse.json(
              {
                error:
                  'Staff members need at least one dashboard section enabled',
              },
              { status: 400 }
            );
          }
        } else {
          nextDashboardPermissions = [];
        }
      } else if (
        rawDashboardPermissions !== undefined &&
        effectiveRole === 'STAFF'
      ) {
        nextDashboardPermissions = sanitizeDashboardPermissions(
          rawDashboardPermissions
        );
        if (!nextDashboardPermissions.some(isDashboardRoutePermissionKey)) {
          return NextResponse.json(
            {
              error:
                'Staff members need at least one dashboard section enabled',
            },
            { status: 400 }
          );
        }
      }
    }

    const update = (client: Pick<typeof prisma, "user">) => client.user.update({
      where: { id, ...(body.updatedAt !== undefined ? { updatedAt: new Date(body.updatedAt) } : {}) },
      data: {
        ...(name !== undefined && { name }),
        ...(email !== undefined && { email, ...(email !== existing.email ? { emailVerified: null } : {}) }),
        ...(countryCode !== undefined && {
          countryCode: countryCode === "" ? null : countryCode,
        }),
        ...(countryName !== undefined && {
          countryName: countryName === "" ? null : countryName,
          ...(country === undefined && {
            country: countryName === "" ? null : countryName,
          }),
        }),
        ...(country !== undefined && {
          country: country === "" ? null : country,
          ...(countryName === undefined && {
            countryName: country === "" ? null : country,
          }),
        }),
        ...(region !== undefined && { region: region === "" ? null : region }),
        ...(city !== undefined && { city: city === "" ? null : city }),
        ...(phone !== undefined && { phone }),
        ...(birthdate !== undefined && { birthdate }),
        ...(gender !== undefined && { gender: gender === "" ? null : gender }),
        ...(image !== undefined && { image: image === "" ? null : image }),
        ...(emailNotifications !== undefined && {
          emailNotifications: Boolean(emailNotifications),
        }),
        ...(smsNotifications !== undefined && {
          smsNotifications: Boolean(smsNotifications),
        }),
        ...(profileCompletionSeen !== undefined && { profileCompletionSeen }),
        ...(role !== undefined && { role }),
        ...(preferredLang !== undefined && {
          preferredLang: preferredLang === '' ? null : preferredLang,
        }),
        ...(nextDashboardPermissions !== undefined && {
          dashboardPermissions: nextDashboardPermissions,
        }),
        ...(nextClarityId !== undefined && { clarityId: nextClarityId }),
      },
    });

    // Lock the acting administrator before changing another account's authority.
    // Concurrent cross-demotions then conflict instead of leaving no administrator.
    const updatedUser = wantsAuthorityChange ? await prisma.$transaction(async tx => {
      const actor = await tx.user.updateMany({ where: { id: session.user.id, role: "ADMIN" }, data: { updatedAt: new Date() } });
      if (actor.count !== 1) throw new Error("AUTHORITY_CHANGED");
      return update(tx);
    }) : await update(prisma);

    if (
      updatedUser.role === 'DONOR'  &&
      (email !== undefined || phone !== undefined || countryCode !== undefined || preferredLang !== undefined || emailNotifications !== undefined || smsNotifications !== undefined)
    ) {
      await upsertProfileForUser(id).catch(() => null);
      if (emailNotifications !== undefined || smsNotifications !== undefined) {
        await setProfileConsent(
          id,
          {
            ...(emailNotifications !== undefined ? { emailOptIn: Boolean(emailNotifications) } : {}),
            ...(smsNotifications !== undefined ? { smsOptIn: Boolean(smsNotifications) } : {}),
            consentSource: isSelf ? 'donor-profile' : 'admin-user-profile',
          },
          { actorId: session.user.id, actorName: session.user.name, actorRole: session.user.role },
        ).catch(() => null);
      }
    }

    if (isAdmin && wantsAuthorityChange) {
      const actor = session.user;
      const targetName = existing.name ?? existing.email ?? id;
      const newR = role ?? existing.role;
      await writeAuditLog({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role ?? 'ADMIN',
        action: 'USER_AUTHORITY_UPDATE',
        messageAr: `${actor.name ?? 'مدير'} عدّل صلاحيات ${targetName}: الدور ${roleLabelAr(newR)}`,
        messageEn: `${actor.name ?? 'Admin'} updated authority for ${targetName} → ${newR}`,
        entityType: 'User',
        entityId: id,
        metadata: {
          role: newR,
          dashboardPermissions: updatedUser.dashboardPermissions,
        },
      });
    }

    const { password: _password, ...safeUpdatedUser } = updatedUser;
    return NextResponse.json({ ...safeUpdatedUser, hasPassword: Boolean(_password) });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "P2025" || code === "P2034") return NextResponse.json({ error: "PROFILE_CONFLICT" }, { status: 409 });
    if (code === "P2002") return NextResponse.json({ error: "EMAIL_EXISTS" }, { status: 409 });
    if (error instanceof Error && error.message === "AUTHORITY_CHANGED") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    console.error('Error updating user:', error);
    return NextResponse.json(
      { error: 'Failed to update user' },
      { status: 500 }
    );
  }
}

/** Placeholder identity written over a deleted account. `.invalid` is a reserved
 * TLD, so nothing is ever delivered to it, and the id keeps `email` unique. */
const DELETED_DONOR_NAME = 'متبرع محذوف';
function deletedEmailFor(id: string) {
  return `deleted+${id}@deleted.invalid`;
}

// DELETE /api/users/[id] - Close an account (admin only).
//
// Financial records are append-only, so this never deletes the user row or
// anything that hangs off it financially. Donations, subscriptions, receipts
// and certificates keep pointing at the same donorId. What goes is the person:
// their personal data is overwritten, sign-in is made impossible, and saved
// cards, OAuth links, sessions and cart are removed.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await getServerSession(authOptions);
    const adminDenied = requireAdminSession(session);
    if (adminDenied) return adminDenied;

    if (session!.user.id === id) {
      return NextResponse.json({ error: 'You cannot delete your own account' }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true, email: true, role: true },
    });

    if (!user) {
      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      );
    }

    if (user.role === "ADMIN") return NextResponse.json({ error: "ADMIN_ACCOUNT_CHANGE_ROLE_FIRST" }, { status: 409 });

    // A live plan would keep charging a card whose owner no longer has an
    // account to manage it. Cancel it first (the monthly dashboard cancels at
    // the provider), then close the account.
    const livePlans = await prisma.subscription.count({
      where: { donorId: id, status: { in: ['ACTIVE', 'PAUSED'] } },
    });
    if (livePlans > 0) {
      return NextResponse.json(
        {
          error: 'ACTIVE_SUBSCRIPTIONS',
          message: `This donor has ${livePlans} active or paused recurring plan(s). Cancel them before deleting the account.`,
        },
        { status: 409 }
      );
    }

    const donationCount = await prisma.donation.count({ where: { donorId: id } });

    await prisma.$transaction(async (tx) => {
      const current = await tx.user.findUnique({ where: { id }, select: { role: true } });
      if (!current || current.role === "ADMIN") throw new Error("ACCOUNT_CHANGED");
      if (await tx.subscription.count({ where: { donorId: id, status: { in: ["ACTIVE", "PAUSED"] } } })) throw new Error("ACTIVE_SUBSCRIPTIONS");
      await tx.account.deleteMany({ where: { userId: id } });
      await tx.donorLoginIdentity.deleteMany({ where: { userId: id } });
      await tx.donorLoginChallenge.updateMany({ where: { OR: [{ linkUserId: id }, { invitationUserId: id }] }, data: { consumed: true } });
      await tx.session.deleteMany({ where: { userId: id } });
      await tx.cartItem.deleteMany({ where: { userId: id } });
      // Inactive plans retain their history but cannot reference a removed card.
      await tx.subscription.updateMany({ where: { donorId: id, status: { notIn: ["ACTIVE", "PAUSED"] } }, data: { paymentCardId: null } });
      await tx.creditCard.deleteMany({ where: { userId: id } });
      await tx.donorCommunicationProfile.updateMany({ where: { userId: id }, data: { email: null, phone: null, doNotContact: true, emailOptIn: false, smsOptIn: false, whatsappOptIn: false } });
      await tx.user.update({
        where: { id },
        data: {
          name: DELETED_DONOR_NAME,
          email: deletedEmailFor(id),
          emailVerified: null,
          image: null,
          password: null,
          phone: null,
          birthdate: null,
          gender: null,
          city: null,
          region: null,
          clarityId: null,
          country: null, countryCode: null, countryName: null,
          registeredAt: null, verifiedAt: null,
          role: 'DONOR',
          dashboardPermissions: [],
          emailNotifications: false,
          smsNotifications: false,
        },
      });
    });

    const actor = session!.user;
    await writeAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role ?? 'ADMIN',
      action: 'USER_DELETE',
      messageAr: `${actor.name ?? 'مدير'} حذف حساب المستخدم ${user.name ?? user.email ?? id} (أُخفيت بياناته الشخصية وبقيت سجلاته المالية: ${donationCount} تبرع)`,
      messageEn: `${actor.name ?? 'Admin'} closed and anonymized user ${user.email ?? id}; ${donationCount} donation record(s) kept`,
      entityType: 'User',
      entityId: id,
      metadata: { previousRole: user.role, donationsKept: donationCount },
    });

    return NextResponse.json(
      {
        message: 'Account closed. Personal data removed; donation and subscription records kept.',
        donationsKept: donationCount,
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof Error && ["ACCOUNT_CHANGED", "ACTIVE_SUBSCRIPTIONS"].includes(error.message)) return NextResponse.json({ error: error.message }, { status: 409 });
    if ((error as { code?: string })?.code === "P2034") return NextResponse.json({ error: "ACCOUNT_CHANGED" }, { status: 409 });
    console.error('Error deleting user:', error);
    return NextResponse.json(
      { error: 'Failed to delete user' },
      { status: 500 }
    );
  }
}

