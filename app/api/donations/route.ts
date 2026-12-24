import { validateOrderAmounts } from "@/lib/donations/order-amounts";
import { subscriptionPaymentSequence } from "@/lib/dashboard/subscription-payment-sequence";
import { loadDonationFinancialSummaries } from "@/lib/dashboard/donation-financial-summary";
import type { Prisma } from "@prisma/client";
import { resolveNewCardPaymentRoute } from "@/lib/donations/payment-routing-server";
import { donorAccountStatus } from "@/lib/dashboard/donor-account";
import { getTrackingClientIp } from "@/lib/tracking/client-ip";
import { donationPaymentEvidence } from "@/lib/donations/payment-evidence";
import { POST as createCartDonation } from "@/app/api/cart/payment/route";
import { isOrderType, isRecurringFrequency } from "@/lib/donations/recurring-schedule";
import { NextRequest, NextResponse } from "next/server";
import { donationProviderWhere } from "@/lib/dashboard/donation-provider-filter";
import { prisma } from "@/lib/prisma";
import { donationStatusWhere } from "@/lib/dashboard/donation-usd-revenue";
import { donationListSafeFields } from "@/lib/dashboard/donation-list-privacy";
import { isValidLocale } from "@/lib/locales";
import { getServerSession } from "next-auth";
import { authOptions } from "../auth/[...nextauth]/options";
import { resolveReferralId } from "@/lib/referral-server";
import { userHasDashboardPermission } from "@/lib/dashboard/permissions";
import { isRevenueDashboardUser } from "@/lib/dashboard/api-auth";
import { writeAuditLog } from "@/lib/audit-log";
import {
  convertAmountInCurrencyToUsd,
  normalizeDonationCurrencyCode,
} from "@/lib/exchange/convert-amount-in-currency-to-usd";
import {
  countryCodeFromPhone,
  getDonorCountryCodeForSnapshot,
  normalizeDonorCountryCode,
} from "@/lib/donations/donor-country-code";
import { sanitizeDonationAttribution } from "@/lib/attribution/sanitize";
import { hasVisitIdentifier } from "@/lib/site-security/visit-identifier";
import { inferLocaleFromRequest } from "@/lib/preferred-lang";
import { resolveGuestDonor } from "@/lib/users/resolve-guest-donor";
import { istanbulDateKeysToUtcRange } from "@/lib/admin/istanbul-calendar";
import { mintDonationAccessToken } from "@/lib/donations/access-token";
import {
  donationFrequencyWhere,
  recurringDonationWhere,
  loadSubscriptionFrequencies,
  parseFrequencyParam,
} from "@/lib/dashboard/recurring-frequency-filter";
import {
  campaignWhereForDonationSearch,
  campaignTranslationWhereForDonationSearch,
  categoryWhereForDonationSearch,
  categoryTranslationWhereForDonationSearch,
  donationWhereForIds,
  donationWhereForDonorSearch,
  userWhereForDonorSearch,
  cardLast4SearchTerm,
} from "@/lib/dashboard/donation-search";
import { rawCommand, drainCursor } from "@/lib/prisma-raw-command";

/** Donation ids whose stored `providerRaw.cardSummary.last4` matches the given 4 digits. Never the PAN itself.
 *  A fixed `limit` still silently drops any match past it (vercel[bot] review, 2026-12-14, after an
 *  earlier fix only raised that ceiling from ~101 to 500), so this pages through every batch via
 *  `getMore` instead of capping the result set at all  the 20,000-doc sanity cap in `drainCursor`
 *  is far above anything a 4-digit card suffix could plausibly match. */
async function donationIdsForCardLast4(last4: string): Promise<string[]> {
  const rows = await drainCursor(
    (command) => prisma.$runCommandRaw(command),
    await prisma.$runCommandRaw(
      rawCommand({ find: "Donation", filter: { "providerRaw.cardSummary.last4": last4 }, projection: { _id: 1 }, batchSize: 1000 }),
    ),
    "Donation",
  );
  return rows
    .map((row) => {
      const id = row._id as { $oid?: string } | string | undefined;
      return typeof id === "string" ? id : id?.$oid;
    })
    .filter((id): id is string => Boolean(id));
}
import { resolveDonationRelationFilterIds } from "@/lib/dashboard/donation-relation-filters";
import { accountingDateWhere, canUseAccountingDate } from "@/lib/dashboard/accounting-date-where";
import { dashboardLocaleWhere, dashboardCountryWhere } from "@/lib/dashboard/donation-location-scope";
import { dashboardDonationDateSortField } from "@/lib/dashboard/donation-ledger-date";
import { verifyTurnstileToken } from "@/lib/site-security/turnstile";
import { recordTurnstileRefusal } from "@/lib/site-security/turnstile-refusals";

// GET /api/donations - Get all donations (admin) or user's donations
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const campaignId = searchParams.get("campaignId");
    const userId = searchParams.get("userId");
    const categoryId = searchParams.get("categoryId");
    const referralId = searchParams.get("referralId");
    const search = searchParams.get("search")?.trim();
    const startParam = searchParams.get("start"); // YYYY-MM-DD
    const endParam = searchParams.get("end"); // YYYY-MM-DD
    const sortBy = searchParams.get("sortBy") === "amount" ? "amount" : "date";
    const sortOrder = searchParams.get("sortOrder") === "asc" ? "asc" : "desc";
    const requestedPage = Number.parseInt(searchParams.get("page") || "1", 10);
    const requestedLimit = Number.parseInt(searchParams.get("limit") || "10", 10);
    // Never pass negative or NaN skip/take into Prisma, including on legacy views.
    const limit = Number.isSafeInteger(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, 100)
      : 10;
    const validPage = Number.isSafeInteger(requestedPage) && requestedPage > 0
      && Number.isSafeInteger((requestedPage - 1) * limit);
    const page = validPage ? requestedPage : 1;
    const skip = (page - 1) * limit;

    // Dashboard sends YYYY-MM-DD keys in the Istanbul calendar  interpret
    // both ends as Istanbul day boundaries so the donations list agrees with
    // the chart/stats (UTC midnight was clipping 3 hours off every day).
    const dateFilter: { gte?: Date; lte?: Date } = {};
    if (startParam && endParam) {
      const r = istanbulDateKeysToUtcRange(startParam, endParam);
      dateFilter.gte = r.startDate;
      dateFilter.lte = r.endDate;
    } else if (startParam) {
      dateFilter.gte = istanbulDateKeysToUtcRange(startParam, startParam).startDate;
    } else if (endParam) {
      dateFilter.lte = istanbulDateKeysToUtcRange(endParam, endParam).endDate;
    }

    const isAdmin = isRevenueDashboardUser(session);
    const recurringStaff = !isAdmin && userHasDashboardPermission(session.user, "monthly");
    const dashboardReader = isAdmin || recurringStaff;
    const subscriptionOnly =
      dashboardReader &&
      (searchParams.get("subscriptionOnly") === "true" || searchParams.get("subscriptionOnly") === "1");
    if (recurringStaff && !subscriptionOnly) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const donationTypeFilter = isAdmin ? searchParams.get("donationType") : null;
    const statusFilter = dashboardReader ? searchParams.get("status") : null;
    const localeFilter = dashboardReader ? searchParams.get("locale")?.trim() : null;
    const countryFilter = dashboardReader ? searchParams.get("country")?.trim() : null;
    // Recurring cadence of the plan behind the charge (DAILY | FRIDAY | MONTHLY)  implies
    // subscription-only, since a one-time gift has no plan.
    const frequencyFilter = dashboardReader ? parseFrequencyParam(searchParams.get("frequency")) : null;

    // Explicit opt-in only: existing donor and admin listing clients still
    // filter by creation date. The dashboard's settled-date view follows the
    // chart's paidAt/createdAt financial calendar, and requires revenue access.
    const useAccountingDate = canUseAccountingDate({
      revenueAuthorized: isAdmin,
      dateBasis: searchParams.get("dateBasis"),
      start: startParam,
      end: endParam,
    });
    const accountingWhere = useAccountingDate
      ? accountingDateWhere(
          statusFilter,
          dateFilter.gte as Date,
          dateFilter.lte as Date
        )
      : null;

    const baseWhere: Record<string, unknown> = {
      ...(userId && { donorId: userId }),
      ...(referralId && isAdmin && { referralId }),
      ...(subscriptionOnly && { subscriptionId: { not: null } }),
      ...(donationTypeFilter === "MONTHLY" && { subscriptionId: { not: null } }),
      ...(!dashboardReader && { donorId: session.user.id }),
      ...(!useAccountingDate && Object.keys(dateFilter).length > 0 && { createdAt: dateFilter }),
    };

    // Resolve project/category links using their scalar ObjectId columns first.
    // This keeps the main donation query on Donation fields and avoids a slow
    // nested relation traversal on the high-volume dashboard listing.
    const relatedFilters: Record<string, unknown>[] = [];
    const relationIds = await resolveDonationRelationFilterIds({
      campaignId,
      categoryId: dashboardReader ? categoryId : null,
    });
    if (campaignId && campaignId !== "all") {
      const donationIds = relationIds.campaignDonationIds ?? [];
      relatedFilters.push(donationWhereForIds(donationIds));
    }

    if (categoryId && categoryId !== "all" && isAdmin) {
      relatedFilters.push(donationWhereForIds(relationIds.categoryDonationIds ?? []));
    }

    // Search donor/project/category fields in their owning collections first,
    // then join back through scalar IDs. The old mixed OR also applied
    // `contains` to the ObjectId-backed donation id, which made every non-empty
    // search fail on MongoDB.
    let searchWhere: Record<string, unknown> | null = null;
    if (search && isAdmin) {
      const cardLast4 = cardLast4SearchTerm(search);
      const [
        matchingDonors,
        matchingDonations,
        matchingCampaigns,
        matchingCampaignTranslations,
        matchingCategories,
        matchingCategoryTranslations,
        cardLast4DonationIds,
      ] = await Promise.all([
        prisma.user.findMany({
          where: userWhereForDonorSearch(search),
          select: { id: true },
        }),
        prisma.donation.findMany({
          where: { providerOrderId: { contains: search, mode: "insensitive" } },
          select: { id: true },
        }),
        prisma.campaign.findMany({
          where: campaignWhereForDonationSearch(search),
          select: { id: true },
        }),
        prisma.campaignTranslation.findMany({
          where: campaignTranslationWhereForDonationSearch(search),
          select: { campaignId: true },
        }),
        prisma.category.findMany({
          where: categoryWhereForDonationSearch(search),
          select: { id: true },
        }),
        prisma.categoryTranslation.findMany({
          where: categoryTranslationWhereForDonationSearch(search),
          select: { categoryId: true },
        }),
        // Four digits and nothing else: match the card's last 4 digits, never the PAN itself.
        cardLast4 ? donationIdsForCardLast4(cardLast4) : Promise.resolve<string[]>([]),
      ]);
      const donorIds = matchingDonors.map(({ id }) => id);
      const campaignIds = [...new Set([
        ...matchingCampaigns.map(({ id }) => id),
        ...matchingCampaignTranslations.map(({ campaignId }) => campaignId),
      ])];
      const categoryIds = [...new Set([
        ...matchingCategories.map(({ id }) => id),
        ...matchingCategoryTranslations.map(({ categoryId }) => categoryId),
      ])];
      const [campaignDonationLinks, categoryDonationLinks] = await Promise.all([
        campaignIds.length > 0
          ? prisma.donationItem.findMany({
              where: { campaignId: { in: campaignIds } },
              select: { donationId: true },
            })
          : Promise.resolve([]),
        categoryIds.length > 0
          ? prisma.donationCategoryItem.findMany({
              where: { categoryId: { in: categoryIds } },
              select: { donationId: true },
            })
          : Promise.resolve([]),
      ]);
      const matchingDonationIds = [
        ...new Set([
          ...matchingDonations.map(({ id }) => id),
          ...campaignDonationLinks.map(({ donationId }) => donationId),
          ...categoryDonationLinks.map(({ donationId }) => donationId),
          ...cardLast4DonationIds,
          ...(/^[a-f0-9]{24}$/i.test(search) ? [search] : []),
        ]),
      ];
      if (donorIds.length === 0 && matchingDonationIds.length === 0) {
        return NextResponse.json({
          donations: [],
          pagination: { total: 0, pages: 0, page, limit },
        });
      }
      searchWhere = donationWhereForDonorSearch(donorIds, matchingDonationIds);
    }

    const localeWhere = dashboardLocaleWhere(localeFilter);
    const countryWhere = dashboardCountryWhere(countryFilter);

    // ONE_TIME means "no subscriptionId". MongoDB may store it as null or
    // omit the field entirely; cover both with isSet:false || null.
    const donationTypeWhere =
      donationTypeFilter === "ONE_TIME"
        ? { OR: [{ subscriptionId: null }, { subscriptionId: { isSet: false } }] }
        : null;

    // The recurring dashboard's payments table (`subscriptionOnly`) lists recurring plans' charges only:
    // a Ramadan schedule's charges are Ramadan donations and stay out of it (owner, 2026-12-08).
    const frequencyWhere = subscriptionOnly && dashboardReader ? recurringDonationWhere(frequencyFilter) : donationFrequencyWhere(frequencyFilter);

    // ناجح / قيد التأكيد / فاشل, as the tables show them.
    const statusWhere = donationStatusWhere(statusFilter);

    const providerWhere = isAdmin ? donationProviderWhere(searchParams.get("provider")) : null;
    // Inline (no new import: sandboxed route tests load this file with a fixed import list). Must equal SOURCE_CHANNELS.
    const DONATION_SOURCE_CHANNELS: readonly string[] = ["facebook", "instagram", "whatsapp", "email", "google_ads", "google_search", "tiktok", "direct", "other", "unknown"];
    // "a,b" means any of them, as the chart and the export read it. A single value used to be the only form
    // accepted here, so choosing two sources filtered the indicators and left this list unfiltered.
    const sourceValues = [...new Set((searchParams.get("source") ?? "").split(",").map((value) => value.trim()))].filter((value) => DONATION_SOURCE_CHANNELS.includes(value));
    const sourceWhere = !isAdmin || sourceValues.length === 0 ? null : sourceValues.length === 1 ? { sourceChannel: sourceValues[0] } : { sourceChannel: { in: sourceValues } };
    // Keep prior audited behavior: suppress superseded failures in the
    // expressly opted-in operational overview, never in donor/audit history.
    // "1" keeps the earlier contract (never inside an explicit FAILED view). "all" also hides them there, so the
    // failed view lists exactly the attempts the failure indicator counts (owner decision, 2026-12-07).
    const hideRecoveredParam = searchParams.get("hideRecoveredFailures");
    const hideRecoveredFailures = isAdmin && (hideRecoveredParam === "all" || (hideRecoveredParam === "1" && statusFilter !== "FAILED"));
    const recoveredViewWhere = hideRecoveredFailures
      ? { OR: [{ status: { not: "FAILED" } }, { overviewRecoveredByDonationId: null }, { overviewRecoveredByDonationId: { isSet: false } }] }
      : null;
    const extraFilters = [...relatedFilters, searchWhere, localeWhere, countryWhere, donationTypeWhere, frequencyWhere, statusWhere, providerWhere, sourceWhere, accountingWhere, recoveredViewWhere].filter(
      (w) => w != null
    );
    const where: Record<string, unknown> =
      extraFilters.length > 0 ? { AND: [baseWhere, ...extraFilters] } : baseWhere;

    const dateSortField = dashboardDonationDateSortField(
      useAccountingDate ? "accounting" : null,
      statusFilter,
      sortBy
    );
    // The revenue accounting view is paged while reconciling chart totals.
    // When many donations share paidAt/createdAt (or amount), a stable _id
    // tie-breaker prevents duplicate/omitted records between adjacent pages.
    // Keep legacy list orderBy shape unchanged for existing callers.
    const primaryOrder: Prisma.DonationOrderByWithRelationInput =
      { [dateSortField]: sortOrder };
    const orderBy: Prisma.DonationOrderByWithRelationInput | Prisma.DonationOrderByWithRelationInput[] =
      useAccountingDate ? [primaryOrder, { id: sortOrder }] : primaryOrder;

    const total = await prisma.donation.count({ where });
    const donations = await prisma.donation.findMany({
      where,
      // Defense in depth: don't fetch bearer receipt keys, card payloads or
      // private reconciliation state at all. providerRaw is retained server-
      // side ONLY to derive securityMode, and stripped before serialization.
      omit: {
        accessToken: true, cardDetails: true,
        originalDonorId: true, providerAuthCode: true, providerHostRefNum: true,
        paypalOrderId: true, paypalCaptureId: true,
        bankOperations: true, bankOperationLock: true,
        bankOperationsRevision: true, bankLastInquiry: true,
        reconciliationLeaseToken: true, reconciliationLeaseUntil: true,
        reconciliationNextAt: true, reconciliationCheckedAt: true,
        // Attribution and conversion timestamps remain server-side input for
        // the revenue team's source badge. The serializer strips them for
        // donors and sanitizes legacy snapshots for revenue readers.
      },
      include: {
        donor: { select: { id: true, name: true, email: true, image: true, password: true, verifiedAt: true, registeredAt: true, emailVerified: true, _count: { select: { accounts: true } } } },
        items: { include: { campaign: { select: { id: true, title: true, images: true } } } },
        categoryItems: { include: { category: { select: { id: true, name: true } } } },
        // A waqf purchase has no project or category line; without this the row read as a gift to nothing.
        waqfItems: { select: { unit: true, count: true, amount: true } },
        comments: { orderBy: { createdAt: "desc" }, take: 1 },
        referral: { select: { id: true, code: true, name: true } },
      },
      orderBy,
      skip,
      take: limit,
    });
    // Subscription payment sequence: is this row the signup charge or the Nth
    // automatic renewal? Stripe's `billingReason` is authoritative when present;
    // for legacy rows we fall back to the row's position within its subscription.
    // Ranked over the whole subscription (not just this page) so paging can't
    // change a donation's cycle number.
    const pageSubscriptionIds = [
      ...new Set(donations.map((d) => d.subscriptionId).filter(Boolean) as string[]),
    ];
    const siblings = pageSubscriptionIds.length ? await prisma.donation.findMany({
      where: { subscriptionId: { in: pageSubscriptionIds } },
      select: { id: true, subscriptionId: true, status: true, paidAt: true, createdAt: true, billingReason: true, providerTxnType: true },
    }) : [];
    const sequenceById = subscriptionPaymentSequence(siblings);
    const financialById = await loadDonationFinancialSummaries(prisma, donations.filter(row => ["ALBARAKA", "PAYFOR"].includes(row.provider || "")).map(row => row.id));

    // `type` stays MONTHLY for every plan charge (older screens key off it); `frequency` is the
    // plan's real cadence.
    const frequencyOf = await loadSubscriptionFrequencies(prisma, pageSubscriptionIds);
    // Which of this page's plans are Ramadan schedules, so a row can say so and not read as a monthly renewal.
    const ramadanPlanIds = new Set<string>(pageSubscriptionIds.length
      ? (await prisma.subscription.findMany({ where: { id: { in: pageSubscriptionIds }, frequency: "RAMADAN" }, select: { id: true } }).catch(() => [] as Array<{ id: string }>)).map((row) => row.id)
      : []);

    // How many failed attempts each settled row on this page superseded (display only; see donation-overview-recovery).
    const settledIds = isAdmin ? donations.filter((row) => row.status === "PAID").map((row) => row.id) : [];
    const supersededRows = settledIds.length ? await prisma.donation.findMany({
      // donorId first: it is indexed, the marker is not.
      where: { donorId: { in: [...new Set(donations.filter((row) => row.status === "PAID").map((row) => row.donorId))] }, status: "FAILED", overviewRecoveredByDonationId: { in: settledIds } },
      select: { overviewRecoveredByDonationId: true },
    }) : [];
    const recoveredAttemptsById = new Map<string, number>();
    for (const row of supersededRows) {
      if (row.overviewRecoveredByDonationId) recoveredAttemptsById.set(row.overviewRecoveredByDonationId, (recoveredAttemptsById.get(row.overviewRecoveredByDonationId) ?? 0) + 1);
    }

    const formattedDonations = donations.map((donation) => ({
      // Compute derived gateway evidence from the complete server-side row,
      // then serialize only the donor-visible subset; never expose bearer
      // receipt tokens, raw provider responses, stored card payloads or locks.
      ...donationListSafeFields(donation, { revenueAuthorized: isAdmin }),
      securityMode: donationPaymentEvidence(donation).securityMode,
      type: donation.subscriptionId ? ("MONTHLY" as const) : ("ONE_TIME" as const),
      frequency: donation.subscriptionId ? frequencyOf(donation.subscriptionId) : null,
      ramadan: Boolean(donation.subscriptionId && ramadanPlanIds.has(donation.subscriptionId)),
      subscriptionCycle: sequenceById.get(donation.id)?.subscriptionCycle ?? null,
      renewalNumber: sequenceById.get(donation.id)?.renewalNumber ?? null,
      testCycle: sequenceById.get(donation.id)?.testCycle ?? null,
      isRecurringCharge: sequenceById.get(donation.id)?.isRecurringCharge ?? donationPaymentEvidence(donation).isRecurringCharge,
      financialSummary: financialById.get(donation.id) ?? null,
      recoveredAttempts: recoveredAttemptsById.get(donation.id) ?? 0,
      fees: donation.fees,
      teamSupport: donation.teamSupport,
      // Legacy rows can have paymentMethod unset in MongoDB even though every
      // current create path sets CARD or PAYPAL. Default to CARD on read so
      // table cells / receipts never render blank.
      paymentMethod: donation.paymentMethod ?? "CARD",
      donor: { id: donation.donor.id, name: donation.donor.name, email: donation.donor.email, image: donation.donor.image, accountStatus: donorAccountStatus(donation.donor) },
      campaigns: donation.items.map((item) => ({ id: item.campaign.id, title: item.campaign.title, images: item.campaign.images })),
      categories: (donation.categoryItems ?? []).map((ci) => ({ id: ci.category.id, name: ci.category.name })),
      waqf: ((donation as { waqfItems?: Array<{ unit: string; count: number; amount: number }> }).waqfItems ?? []).map((w) => ({ unit: w.unit, count: w.count, amount: w.amount })),
      referral: donation.referral ? { id: donation.referral.id, code: donation.referral.code, name: donation.referral.name } : null,
    }));
    return NextResponse.json({
      donations: formattedDonations,
      pagination: { total, pages: Math.ceil(total / limit), page, limit },
    });
  } catch (error) {
    console.error("Error fetching donations:", error);
    return NextResponse.json(
      { error: "Failed to fetch donations" },
      { status: 500 }
    );
  }
}

// POST /api/donations - Create a new donation
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body) || !isOrderType(body.type ?? "ONE_TIME")) {
      return NextResponse.json({ error: "Unsupported donation type" }, { status: 400 });
    }
    // Legacy dialogs and the Minbar checkout must create the same provider-linked
    // plan. The old monthly path omitted provider/card linkage and could never renew.
    if (isRecurringFrequency(body.type)) {
      return createCartDonation(new NextRequest(request.url, {
        method: "POST", headers: request.headers, body: JSON.stringify(body),
      }));
    }
    const session = await getServerSession(authOptions);
    const clientIp = getTrackingClientIp(request.headers);
    const userAgent = request.headers.get("user-agent")?.slice(0, 500) || undefined;
    const attribution = sanitizeDonationAttribution({
      ...((body.attribution && typeof body.attribution === "object" && !Array.isArray(body.attribution)
        ? body.attribution
        : {}) as Record<string, unknown>),
      user_agent: userAgent,
      client_ip: clientIp,
      client_ip_address: undefined,
    }, request.headers.get("cookie"));

    const {
      items,
      categoryItems,
      currency,
      teamSupport = 0,
      coverFees = false,
      paymentMethod,
      referralCode,
      referralId: bodyReferralId,
      locale: donationLocale,
      guest,
    } = body;

    const hasCampaignItems = items?.length > 0;
    const hasCategoryItems = categoryItems?.length > 0;

    // Validate: need at least one of items or categoryItems
    if ((!hasCampaignItems && !hasCategoryItems) || !currency || !paymentMethod) {
      return NextResponse.json(
        { error: "Items or categoryItems, currency, and payment method are required" },
        { status: 400 }
      );
    }

    // Amounts come from the browser: refuse anything that is not a finite positive line amount or a
    // non-negative team support before a total is computed (see lib/donations/order-amounts.ts).
    const amountProblem = validateOrderAmounts({ items, categoryItems, teamSupport });
    if (amountProblem) {
      return NextResponse.json({ error: amountProblem, code: "INVALID_AMOUNT" }, { status: 400 });
    }

    /* Our own pages always send a visit identifier; a script posting straight
       here does not. Same message as the robot check: reloading the page fixes it. */
    if (paymentMethod === "CARD" && !session?.user?.id && !hasVisitIdentifier(attribution)) {
      console.warn("[checkout] guest card order refused: no visit identifier");
      return NextResponse.json({ error: "Verification failed. Please reload the page and try again.", code: "TURNSTILE_FAILED" }, { status: 400 });
    }

    let robotCheckPassed = false;
    // Guest CARD checkouts only — see app/api/cart/payment/route.ts for why.
    if (paymentMethod === "CARD" && !session?.user?.id) {
      const turnstile = await verifyTurnstileToken(body.turnstileToken, clientIp);
      if (!turnstile.ok) {
        /* Written down so "is the check costing us real donors?" has a number
           behind it. Not awaited: the visitor is being refused either way. */
        recordTurnstileRefusal({ reason: turnstile.reason, headers: request.headers, currency: typeof currency === "string" ? currency : null });
        return NextResponse.json({ error: "Verification failed. Please reload the page and try again.", code: "TURNSTILE_FAILED" }, { status: 400 });
      }
      robotCheckPassed = turnstile.confirmed === true;
    }

    /* Per-channel switches. Always `recurring: false` here: every recurring order
       was handed to the cart route above, which runs its own check. */
    const channelRefusal = await import("@/lib/site-security/feature-switches")
      .then((m) => m.donationChannelRefusal(request, {
        paymentMethod: String(paymentMethod),
        recurring: false,
        signedIn: Boolean(session?.user?.id),
      }))
      .catch(() => null);
    if (channelRefusal) return channelRefusal;

    /* Donors blocked by hand  see the cart route for why the e-mail and phone
       are checked and not only the account. */
    const blockRefusal = await import("@/lib/site-security/donor-block")
      .then((m) => m.donorBlockRefusal(request, {
        userId: session?.user?.id ?? null,
        email: session?.user?.email ?? guest?.email,
        phone: guest?.phone,
      }))
      .catch(() => null);
    if (blockRefusal) return blockRefusal;

    const paymentRoute = await resolveNewCardPaymentRoute(request.headers, { method: paymentMethod, type: "ONE_TIME", currency: normalizeDonationCurrencyCode(currency), phone: body.routingPhone ?? guest?.phone, userId: session?.user?.id });
    if (paymentRoute && body.expectedGateway && body.expectedGateway !== paymentRoute.gateway) return NextResponse.json({ error: "Payment route changed. Please confirm the updated payment method.", code: "PAYMENT_ROUTING_CHANGED", gateway: paymentRoute.gateway }, { status: 409 });
    // Donation guard. Whether it observes or refuses is the stored mode (OFF/MONITOR/ENFORCE),
    // set from the dashboard. Loaded lazily and fail-open, so a guard problem can never stop a
    // donation or affect payment processing.
    const donationGuard = await import("@/lib/site-security/donation-guard")
      .then((m) => m.checkDonationGuard(request, { paymentMethod: String(paymentMethod), userId: session?.user?.id ?? null, email: session?.user?.email ?? guest?.email, phone: guest?.phone, deviceId: (attribution as Record<string, unknown> | undefined)?.session_id }))
      .catch(() => ({ response: null, keys: null }));
    if (donationGuard.response) return donationGuard.response;

    // Resolve donorId  authenticated user or guest upsert
    let donorId: string;
    let donorName: string | null = null;
    if (session?.user?.id) {
      donorId = session.user.id;
      donorName = session.user.name ?? null;
    } else if (guest) {
      const guestPhone = guest.phone?.trim() || undefined;
      const guestCountry =
        normalizeDonorCountryCode(guest.countryCode) ?? countryCodeFromPhone(guestPhone) ?? undefined;
      const resolved = await resolveGuestDonor(
        prisma,
        {
          firstName: guest.firstName,
          lastName: guest.lastName,
          email: guest.email,
          phone: guest.phone,
          countryCode: guestCountry ?? null,
          city: guest.city ?? null,
          region: guest.region ?? null,
        },
        { preferredLang: inferLocaleFromRequest(request, donationLocale) ?? null }
      );
      donorId = resolved.donorId;
      donorName = resolved.donorName;
    } else {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const donorCountrySnapshot =
      session?.user?.id
        ? (await getDonorCountryCodeForSnapshot(prisma, donorId)) ?? undefined
        : normalizeDonorCountryCode(guest?.countryCode) ??
          countryCodeFromPhone(guest?.phone) ??
          ((await getDonorCountryCodeForSnapshot(prisma, donorId)) ?? undefined);

    // Card payments are handled via PayFor 3D Secure redirect flow (we do not store PAN/CVV).

    // Calculate totals from both items and categoryItems
    const campaignTotal = hasCampaignItems ? items.reduce((sum: number, item: { amount: number }) => sum + item.amount, 0) : 0;
    const categoryTotal = hasCategoryItems ? categoryItems.reduce((sum: number, item: { amount: number }) => sum + item.amount, 0) : 0;
    const totalAmount = campaignTotal + categoryTotal;
    const fees = (totalAmount + teamSupport) * 0.03;
    const finalTotalAmount = totalAmount + teamSupport + (coverFees ? fees : 0);

    const currencyNorm = normalizeDonationCurrencyCode(currency);
    let donationTotalUsd: number;
    try {
      donationTotalUsd = await convertAmountInCurrencyToUsd(finalTotalAmount, currencyNorm);
    } catch (e) {
      console.error("convertAmountInCurrencyToUsd (donation total):", e);
      return NextResponse.json(
        { error: "Exchange rate unavailable. Please try again in a moment." },
        { status: 503 }
      );
    }

    type CampaignItemIn = {
      campaignId: string;
      amount: number;
      amountUSD?: number;
      shareCount?: number;
    };
    type CategoryItemIn = { categoryId: string; amount: number; amountUSD?: number };

    let campaignItemsResolved: Array<{
      campaignId: string;
      amount: number;
      amountUSD: number;
      shareCount?: number;
    }> = [];
    let categoryItemsResolved: Array<{ categoryId: string; amount: number; amountUSD: number }> = [];

    try {
      if (hasCampaignItems) {
        campaignItemsResolved = await Promise.all(
          (items as CampaignItemIn[]).map(async (item) => ({
            campaignId: item.campaignId,
            amount: item.amount,
            amountUSD: await convertAmountInCurrencyToUsd(item.amount, currencyNorm),
            ...(item.shareCount != null && item.shareCount > 0
              ? { shareCount: Math.floor(item.shareCount) }
              : {}),
          }))
        );
      }
      if (hasCategoryItems) {
        categoryItemsResolved = await Promise.all(
          (categoryItems as CategoryItemIn[]).map(async (item) => ({
            categoryId: item.categoryId,
            amount: item.amount,
            amountUSD: await convertAmountInCurrencyToUsd(item.amount, currencyNorm),
          }))
        );
      }
    } catch (e) {
      console.error("convertAmountInCurrencyToUsd (line items):", e);
      return NextResponse.json(
        { error: "Exchange rate unavailable. Please try again in a moment." },
        { status: 503 }
      );
    }

    // Verify all campaigns exist and are active (if any)
    if (hasCampaignItems) {
      const campaignIds = items.map((item: { campaignId: string }) => item.campaignId);
      const campaigns = await prisma.campaign.findMany({
        where: { id: { in: campaignIds } },
      });
      if (campaigns.length !== items.length) {
        return NextResponse.json(
          { error: "One or more campaigns not found" },
          { status: 404 }
        );
      }
      if (campaigns.some((c) => !c.isActive)) {
        return NextResponse.json(
          { error: "One or more campaigns are not active" },
          { status: 400 }
        );
      }
    }

    // Verify all categories exist (if any)
    if (hasCategoryItems) {
      const categoryIds = categoryItems.map((item: { categoryId: string }) => item.categoryId);
      const categories = await prisma.category.findMany({
        where: { id: { in: categoryIds } },
      });
      if (categories.length !== categoryItems.length) {
        return NextResponse.json(
          { error: "One or more categories not found" },
          { status: 404 }
        );
      }
    }

    // Accept either referralId (MongoDB id) or referralCode (string code); validate and use one.
    let referralId: string | null = null;
    if (bodyReferralId && typeof bodyReferralId === "string" && bodyReferralId.trim()) {
      const ref = await prisma.referral.findUnique({
        where: { id: bodyReferralId.trim() },
        select: { id: true },
      });
      referralId = ref?.id ?? null;
    }
    if (referralId == null) {
      referralId = await resolveReferralId(referralCode);
    }

    const validLocale =
      donationLocale && isValidLocale(String(donationLocale).toLowerCase())
        ? String(donationLocale).toLowerCase()
        : null;

    // One-time: create a single Donation (transaction) only
    const donation = await prisma.$transaction(async (tx) => {
      const d = await tx.donation.create({
        data: {
          accessToken: mintDonationAccessToken(),
          amount: totalAmount,
          amountUSD: donationTotalUsd,
          teamSupport,
          coverFees,
          currency: currencyNorm,
          fees: coverFees ? fees : 0,
          totalAmount: finalTotalAmount,
          status: "PAID",
          locale: validLocale ?? undefined,
          attribution: attribution ?? undefined,
          donorCountryCode: donorCountrySnapshot,
          donorId,
          referralId: referralId ?? undefined,
          paymentMethod,
          cardDetails: null,
          ...(paymentRoute ? { provider: paymentRoute.gateway, providerRaw: { paymentRouting: paymentRoute } as unknown as Prisma.InputJsonValue } : {}),
          items: hasCampaignItems
            ? {
                create: campaignItemsResolved.map((item) => ({
                  campaignId: item.campaignId,
                  amount: item.amount,
                  amountUSD: item.amountUSD,
                  ...(item.shareCount != null && item.shareCount > 0
                    ? { shareCount: item.shareCount }
                    : {}),
                })),
              }
            : undefined,
          categoryItems: hasCategoryItems
            ? {
                create: categoryItemsResolved.map((item) => ({
                  categoryId: item.categoryId,
                  amount: item.amount,
                  amountUSD: item.amountUSD,
                })),
              }
            : undefined,
        },
        include: {
          donor: { select: { name: true, email: true } },
          items: { include: { campaign: { select: { title: true } } } },
          categoryItems: { include: { category: { select: { name: true } } } },
        },
      });

      if (validLocale) {
        const donor = await tx.user.findUnique({
          where: { id: donorId },
          select: { preferredLang: true },
        });
        if (donor && donor.preferredLang == null) {
          await tx.user.update({
            where: { id: donorId },
            data: { preferredLang: validLocale },
          });
        }
      }

      return d;
    }, { timeout: 15000 });

    const actorRole = session?.user?.role ?? "DONOR";
    await writeAuditLog({
      actorId: donorId,
      actorName: donorName,
      actorRole,
      action: "DONATION_ONE_TIME_CHECKOUT_START",
      messageAr: `${donorName ?? "متبرع"} بدأ عملية دفع تبرع لمرة واحدة (≈ ${donationTotalUsd.toFixed(0)} USD)`,
      entityType: "Donation",
      entityId: donation.id,
      metadata: { amountUSD: donationTotalUsd, status: "PENDING", provider: paymentRoute?.gateway ?? null },
      stream: "SITE",
    });

    /* What the payment step needs to decide between 2D and 3D. Awaited: it asks at once. */
    if (paymentMethod === "CARD" && !session?.user?.id) await import("@/lib/site-security/payment-risk")
      .then((m) => m.recordCheckoutSignals(donation.id, { robotCheckPassed, checkoutPass: body.checkoutPass })).catch(() => undefined);
    void import("@/lib/site-security/donation-guard").then((m) => m.recordDonationGuardAttempt(donationGuard, [donation.id])).catch(() => undefined);
    // A guest is matched to an existing donor record by email or phone on purpose (it keeps one
    // history per donor), so the account the donation landed on may not be the guest's own. The
    // checkout only needs the donation id and access token, so a guest never gets that account's
    // name and email echoed back; a signed-in donor still sees their own.
    if (!session?.user?.id) {
      const { donor: _donor, ...forGuest } = donation;
      void _donor;
      return NextResponse.json({ success: true, donation: forGuest });
    }
    return NextResponse.json({
      success: true,
      donation,
    });
  } catch (error) {
    console.error("Error creating donation:", error);
    return NextResponse.json(
      { error: "Failed to create donation" },
      { status: 500 }
    );
  }
}
