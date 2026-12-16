import { adminCacheGet, adminCacheKey, adminCacheSet, isFreshRequest } from "@/lib/dashboard/admin-response-cache";
import { subscriptionLifecycleWhere } from "@/lib/donations/subscription-lifecycle";
import { recurringPlanTotals } from "@/lib/dashboard/recurring-plan-totals";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentCalendarMonthIstanbulRange } from "@/lib/admin/current-calendar-month-utc";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import {
  PAID_CONTRIBUTING_FILTER,
  donationRowUsdApprox,
  donationUsdSumFallback,
} from "@/lib/dashboard/donation-usd-revenue";
import { istanbulDateKeysToUtcRange } from "@/lib/admin/istanbul-calendar";
import { donationWhereAll } from "@/lib/donations/mongo-null";
import {
  RECURRING_FREQUENCIES,
  donationFrequencyWhere,
  recurringDonationWhere,
  emptyFrequencyRecord,
  loadSubscriptionFrequencies,
  parseFrequencyParam,
  subscriptionFrequencyWhere,
  type FrequencyFilter,
} from "@/lib/dashboard/recurring-frequency-filter";

/**
 * All-time paid-subscription revenue, ignoring every filter this route takes
 * (period, campaign, category, frequency  see `globalSubPaidWhere` below): the
 * same number for every request, yet it used to be recomputed from scratch on
 * every single page load, including its unbounded `donationUsdSumFallback`
 * fallback when the primary aggregate came back 0 (some legacy donations
 * predate `amountUSD` backfilling). That made this one figure the slowest
 * part of the page regardless of which period the visitor picked, and the
 * likely cause of the 504s this route was timing out with (dashboard audit,
 * 2026-12-13). Same 5-minute-TTL pattern as `registeredDonorsTotalCached` in
 * app/api/users/route.ts  a slow-changing all-time total does not need to be
 * exact to the second.
 */
let allTimeSubRevenueCache: { at: number; value: Promise<number> } | null = null;
function allTimeSubRevenueCached(load: () => Promise<number>): Promise<number> {
  if (!allTimeSubRevenueCache || Date.now() - allTimeSubRevenueCache.at > 5 * 60_000) {
    const value = load().catch((error) => { allTimeSubRevenueCache = null; throw error; });
    allTimeSubRevenueCache = { at: Date.now(), value };
  }
  return allTimeSubRevenueCache.value;
}

function getDateRange(period: string, startParam?: string | null, endParam?: string | null) {
  let endDate: Date;
  let startDate: Date;
  if (startParam && endParam) {
    ({ startDate, endDate } = istanbulDateKeysToUtcRange(startParam, endParam));
  } else if (period === "all") {
    endDate = new Date();
    // "All time" means every record. It used to be "the last 10 years".
    startDate = new Date(0);
    endDate.setUTCHours(23, 59, 59, 999);
  } else {
    endDate = endParam ? new Date(endParam + "T23:59:59.999Z") : new Date();
    startDate = new Date(endDate);
    const days = period === "day" ? 1 : period === "week" ? 7 : 30;
    startDate.setUTCDate(startDate.getUTCDate() - days);
    startDate.setUTCHours(0, 0, 0, 0);
    endDate.setUTCHours(23, 59, 59, 999);
  }
  return { startDate, endDate };
}

/** Subscription-linked donation charges in range (any status  for counts & table) */
function buildDonationChargeBase(
  startDate: Date,
  endDate: Date,
  categoryId: string | null,
  campaignId: string | null,
  referralId: string | null,
  frequency: FrequencyFilter
): Prisma.DonationWhereInput {
  const base: Prisma.DonationWhereInput = {
    subscriptionId: { not: null },
    createdAt: { gte: startDate, lte: endDate },
    ...recurringDonationWhere(frequency),
  };
  if (referralId) base.referralId = referralId;
  if (campaignId && campaignId !== "all") {
    base.items = { some: { campaignId } };
  } else if (categoryId && categoryId !== "all") {
    base.OR = [
      { items: { some: { campaign: { categoryIds: { has: categoryId } } } } },
      { categoryItems: { some: { categoryId } } },
    ];
  }
  return base;
}

/**
 * Same shape as `buildDonationChargeBase`, but windowed on `paidAt` instead of `createdAt`.
 *
 * Revenue is recognised when the money actually settled, which is the rule the overview
 * chart already follows. The month card used `createdAt` + `PAID_DONATION_FILTER`, and that
 * filter's `paidAt` arm is vacuous here  it reads `paidAt != null OR subscriptionId != null`
 * while the base already requires `subscriptionId != null`, so nothing constrained settlement
 * at all. An abandoned checkout (row written optimistically at status=PAID, never settled)
 * therefore counted as revenue in the card but not in the chart, and the two disagreed.
 *
 * Windowing on `paidAt` fixes both halves at once: it recognises revenue on the settlement
 * date AND excludes unsettled rows for free, because a null `paidAt` cannot fall in a range.
 */
function buildDonationSettledBase(
  startDate: Date,
  endDate: Date,
  categoryId: string | null,
  campaignId: string | null,
  referralId: string | null,
  frequency: FrequencyFilter
): Prisma.DonationWhereInput {
  const base: Prisma.DonationWhereInput = {
    subscriptionId: { not: null },
    paidAt: { gte: startDate, lte: endDate },
    ...recurringDonationWhere(frequency),
  };
  if (referralId) base.referralId = referralId;
  if (campaignId && campaignId !== "all") {
    base.items = { some: { campaignId } };
  } else if (categoryId && categoryId !== "all") {
    base.OR = [
      { items: { some: { campaign: { categoryIds: { has: categoryId } } } } },
      { categoryItems: { some: { categoryId } } },
    ];
  }
  return base;
}

function buildDonationChargeAllTimeBase(
  categoryId: string | null,
  campaignId: string | null,
  referralId: string | null,
  frequency: FrequencyFilter
): Prisma.DonationWhereInput {
  const base: Prisma.DonationWhereInput = { subscriptionId: { not: null }, ...recurringDonationWhere(frequency) };
  if (referralId) base.referralId = referralId;
  if (campaignId && campaignId !== "all") {
    base.items = { some: { campaignId } };
  } else if (categoryId && categoryId !== "all") {
    base.OR = [
      { items: { some: { campaign: { categoryIds: { has: categoryId } } } } },
      { categoryItems: { some: { categoryId } } },
    ];
  }
  return base;
}

function buildSubscriptionWhere(
  categoryId: string | null,
  campaignId: string | null,
  referralId: string | null,
  frequency: FrequencyFilter
): Prisma.SubscriptionWhereInput {
  /* A Ramadan schedule is not a recurring plan: it charges chosen days and ends. Counted here it read as a
     monthly plan in MRR and in the plan counts (owner, 2026-12-08). Field-less legacy plans still match. */
  const where: Prisma.SubscriptionWhereInput = { AND: [buildSubscriptionScopeWhere(categoryId, campaignId, referralId), { NOT: { frequency: "RAMADAN" } }] };
  if (!frequency) return where;
  // AND, not spread: the scope may own a top-level OR (category) and so may the cadence.
  return { AND: [where, subscriptionFrequencyWhere(frequency)] };
}

function buildSubscriptionScopeWhere(
  categoryId: string | null,
  campaignId: string | null,
  referralId: string | null
): Prisma.SubscriptionWhereInput {
  const campaignCat: Prisma.SubscriptionWhereInput = {};
  if (campaignId && campaignId !== "all") {
    campaignCat.items = { some: { campaignId } };
  } else if (categoryId && categoryId !== "all") {
    campaignCat.OR = [
      { items: { some: { campaign: { categoryIds: { has: categoryId } } } } },
      { categoryItems: { some: { categoryId } } },
    ];
  }
  if (referralId && Object.keys(campaignCat).length > 0) {
    return { AND: [{ referralId }, campaignCat] };
  }
  if (referralId) return { referralId };
  return campaignCat;
}

function buildDonationItemWhereSub(
  startDate: Date,
  endDate: Date,
  categoryId: string | null,
  campaignId: string | null,
  referralId: string | null,
  frequency: FrequencyFilter
): Prisma.DonationItemWhereInput {
  // Composed with donationWhereAll: assigning `donation.OR` for the category filter used to
  // OVERWRITE the `OR` that the paid filter contributes, silently stripping the paid guard
  // so abandoned checkouts were counted as revenue whenever a category was selected.
  // Windowed on `paidAt` + strict filter for the same reason as the headline cards: these are
  // money totals, so they must agree with the chart on when revenue is recognised.
  const scoped: Prisma.DonationWhereInput = {
    subscriptionId: { not: null },
    paidAt: { gte: startDate, lte: endDate },
    ...recurringDonationWhere(frequency),
  };
  if (referralId) scoped.referralId = referralId;

  const byCampaign = campaignId && campaignId !== "all";
  const byCategory = !byCampaign && categoryId && categoryId !== "all";
  if (byCampaign) scoped.items = { some: { campaignId } };

  const donation = donationWhereAll(
    scoped,
    PAID_CONTRIBUTING_FILTER,
    byCategory
      ? {
          OR: [
            { items: { some: { campaign: { categoryIds: { has: categoryId } } } } },
            { categoryItems: { some: { categoryId } } },
          ],
        }
      : null
  );

  if (byCampaign) return { donation, campaignId };
  if (categoryId && categoryId !== "all") {
    return { donation, campaign: { categoryIds: { has: categoryId } } };
  }
  return { donation };
}

function buildDonationCategoryItemWhereSub(
  startDate: Date,
  endDate: Date,
  categoryId: string | null,
  referralId: string | null,
  frequency: FrequencyFilter
): Prisma.DonationCategoryItemWhereInput {
  // Same inverse-collision fix, and the same paidAt/strict windowing, as buildDonationItemWhereSub.
  const scoped: Prisma.DonationWhereInput = {
    subscriptionId: { not: null },
    paidAt: { gte: startDate, lte: endDate },
    ...recurringDonationWhere(frequency),
  };
  if (referralId) scoped.referralId = referralId;

  if (categoryId && categoryId !== "all") {
    const donation = donationWhereAll(scoped, PAID_CONTRIBUTING_FILTER, {
      OR: [
        { items: { some: { campaign: { categoryIds: { has: categoryId } } } } },
        { categoryItems: { some: { categoryId } } },
      ],
    });
    return { donation, categoryId };
  }
  return { donation: donationWhereAll(scoped, PAID_CONTRIBUTING_FILTER) };
}

/** Settled charges matching `where`, split by the cadence of the plan that produced them. */
async function paidTotalsByFrequency(where: Prisma.DonationWhereInput) {
  const out = emptyFrequencyRecord(() => ({ count: 0, amountUSD: 0 }));
  await Promise.all(
    RECURRING_FREQUENCIES.map(async (f) => {
      const scoped = donationWhereAll(where, donationFrequencyWhere(f));
      const agg = await prisma.donation.aggregate({ where: scoped, _sum: { amountUSD: true }, _count: { id: true } });
      const count = agg._count?.id ?? 0;
      let amountUSD = agg._sum?.amountUSD ?? 0;
      // Same fallback the headline total uses for rows written before amountUSD was stored.
      if (amountUSD === 0 && count > 0) amountUSD = await donationUsdSumFallback(scoped);
      out[f] = { count, amountUSD };
    })
  );
  return out;
}

/**
 * GET /api/admin/subscriptions/overview/stats  recurring plans (daily / every Friday / monthly)
 * and the charges they produced. `?frequency=DAILY|FRIDAY|MONTHLY` narrows everything to one
 * cadence; without it every cadence is included and `byFrequency` splits the totals.
 *
 * Plan amounts are per charge, so every plan-level money figure (MRR and the status split) is
 * reported as a MONTHLY EQUIVALENT  amount × charges per month  or a $1/day plan would count
 * as $1 a month next to a $30/month one.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const denied = requireAdminOrDashboardPermission(session, "monthly");
    if (denied) return denied;

    const searchParams = request.nextUrl.searchParams;
    const cacheKey = adminCacheKey(searchParams);
    if (!isFreshRequest(searchParams)) {
      const hit = adminCacheGet<unknown>("sub-stats", cacheKey);
      if (hit) return NextResponse.json(hit);
    }
    const period = searchParams.get("period") || "all";
    const startParam = searchParams.get("start");
    const endParam = searchParams.get("end");
    const categoryId = searchParams.get("categoryId");
    const campaignId = searchParams.get("campaignId");
    const referralIdParam = searchParams.get("referralId");
    const frequency = parseFrequencyParam(searchParams.get("frequency"));

    let referralId: string | null = null;
    if (referralIdParam) {
      const ref = await prisma.referral.findUnique({
        where: { id: referralIdParam },
        select: { id: true },
      });
      if (!ref) {
        return NextResponse.json({ error: "Referral not found" }, { status: 404 });
      }
      referralId = ref.id;
    }

    const { startDate, endDate } = getDateRange(period, startParam, endParam);
    const subBase = buildSubscriptionWhere(categoryId, campaignId, referralId, frequency);
    // ACTIVE subscription without any settled charge isn't really earning revenue 
    // exclude it from MRR / "التبرعات الشهرية الناشطة" so a failed-only sub doesn't inflate the totals.
    const activeMonthlyWhere: Prisma.SubscriptionWhereInput = {
      ...subBase,
      AND: [subBase, subscriptionLifecycleWhere("ACTIVE")],
    };
    const donationChargeBase = buildDonationChargeBase(startDate, endDate, categoryId, campaignId, referralId, frequency);

    // Revenue and paid counts window on `paidAt` and require settlement, so every money figure on
    // this page is computed the same way the chart computes it. Windowing these on `createdAt`
    // (with the lenient filter, whose `paidAt` arm is vacuous once `subscriptionId` is required)
    // counted abandoned checkouts as income and made the cards disagree with the chart.
    const donationSettledBase = buildDonationSettledBase(startDate, endDate, categoryId, campaignId, referralId, frequency);
    // donationWhereAll, not spread  the base carries a category `OR` that would
    // otherwise be overwritten by the paid filter's own `OR`.
    const donationPaidWhere = donationWhereAll(donationSettledBase, PAID_CONTRIBUTING_FILTER);

    // Failures stay windowed on `createdAt`: a failed charge never settles, so it has no
    // `paidAt` to bucket by, and windowing it on one would silently report zero failures.
    const donationFailedWhere = donationWhereAll(donationChargeBase, { status: "FAILED" as const });
    const donationAllTimeBase = buildDonationChargeAllTimeBase(categoryId, campaignId, referralId, frequency);
    // Strict here too  "all-time revenue" must mean money that actually settled, otherwise the
    // all-time card drifts from the sum of the periods that make it up.
    const donationPaidAllTime = donationWhereAll(donationAllTimeBase, PAID_CONTRIBUTING_FILTER);

    const { monthStart, monthEnd } = getCurrentCalendarMonthIstanbulRange();
    const thisMonthBase = buildDonationSettledBase(
      monthStart,
      monthEnd,
      categoryId,
      campaignId,
      referralId,
      frequency
    );
    // PAID_CONTRIBUTING_FILTER (status=PAID *and* paidAt set), not the lenient
    // PAID_DONATION_FILTER  the card must agree with the chart on what counts as revenue.
    const thisMonthPaid = donationWhereAll(thisMonthBase, PAID_CONTRIBUTING_FILTER);

    const [
      totalCampaigns,
      totalCategories,
      totalUsers,
      totalDonations,
      paidDonationCount,
      failedDonationCount,
      totalAmountResult,
      thisMonthTotalResult,
      allTimeRevenueResult,
      failedTotalResult,
      campaignDonationsSum,
      categoryDonationsSum,
      recentDonations,
      activePlans,
      pausedPlans,
      cancelledPlans,
      paymentFailedPlans,
      paidByFrequency,
      newSubscriptionsInPeriod,
      totalSubscriptionsMatching,
      donationsForSupportFees,
      failedSubscriptionRows,
    ] = await Promise.all([
      prisma.campaign.count(),
      prisma.category.count(),
      prisma.user.count(),
      prisma.donation.count({ where: donationChargeBase }),
      prisma.donation.count({ where: donationPaidWhere }),
      prisma.donation.count({ where: donationFailedWhere }),
      prisma.donation.aggregate({
        _sum: { amountUSD: true },
        where: donationPaidWhere,
      }),
      prisma.donation.aggregate({
        _sum: { amountUSD: true },
        where: thisMonthPaid,
      }),
      prisma.donation.aggregate({
        _sum: { amountUSD: true },
        where: donationPaidAllTime,
      }),
      prisma.donation.aggregate({
        _sum: { amountUSD: true },
        where: donationFailedWhere,
      }),
      prisma.donationItem.aggregate({
        _sum: { amountUSD: true, amount: true },
        _count: { id: true },
        where: buildDonationItemWhereSub(startDate, endDate, categoryId, campaignId, referralId, frequency),
      }),
      prisma.donationCategoryItem.aggregate({
        _sum: { amountUSD: true, amount: true },
        _count: { id: true },
        where: buildDonationCategoryItemWhereSub(startDate, endDate, categoryId, referralId, frequency),
      }),
      prisma.donation.findMany({
        take: 10,
        orderBy: { createdAt: "desc" },
        where: donationChargeBase,
        select: {
          id: true,
          amount: true,
          totalAmount: true,
          amountUSD: true,
          createdAt: true,
          currency: true,
          subscriptionId: true,
          status: true,
          donor: { select: { name: true } },
          items: { select: { campaign: { select: { title: true } } } },
          categoryItems: { select: { category: { select: { name: true } } } },
        },
      }),
      recurringPlanTotals(prisma, activeMonthlyWhere),
      recurringPlanTotals(prisma, { ...subBase, status: "PAUSED" }),
      recurringPlanTotals(prisma, { ...subBase, status: "CANCELLED" }),
      recurringPlanTotals(prisma, { AND: [subBase, subscriptionLifecycleWhere("PAYMENT_FAILED")] }),
      paidTotalsByFrequency(donationPaidWhere),
      prisma.subscription.count({
        where: { ...subBase, createdAt: { gte: startDate, lte: endDate } },
      }),
      prisma.subscription.count({ where: subBase }),
      // These two used to run one after the other once everything above had finished; they
      // do not depend on it, so they ride in the same batch (each database trip is ~130 ms).
      prisma.donation.findMany({
        where: donationPaidWhere,
        select: { amountUSD: true, amount: true, currency: true, totalAmount: true, teamSupport: true, fees: true },
        take: 100000,
      }),
      prisma.donation
        .findMany({ where: donationFailedWhere, distinct: ["subscriptionId"], select: { subscriptionId: true }, take: 5000 })
        .catch(() => []),
    ]);

    let totalAmount = totalAmountResult._sum?.amountUSD ?? 0;
    if (totalAmount === 0 && paidDonationCount > 0) {
      totalAmount = await donationUsdSumFallback(donationPaidWhere);
    }
    let thisMonthRevenue = thisMonthTotalResult._sum?.amountUSD ?? 0;
    if (thisMonthRevenue === 0) {
      const paidThisMonth = await prisma.donation.count({ where: thisMonthPaid });
      if (paidThisMonth > 0) {
        thisMonthRevenue = await donationUsdSumFallback(thisMonthPaid);
      }
    }
    let allTimeRevenue = allTimeRevenueResult._sum?.amountUSD ?? 0;
    if (allTimeRevenue === 0) {
      const allTimePaidCount = await prisma.donation.count({ where: donationPaidAllTime });
      if (allTimePaidCount > 0) {
        allTimeRevenue = await donationUsdSumFallback(donationPaidAllTime);
      }
    }
    // Every plan-level money figure below is a monthly equivalent (see planTotalsByFrequency).
    const activeSubscriptionCount = activePlans.total.count;
    const pausedSubscriptionCount = pausedPlans.total.count;
    const cancelledSubscriptionCount = cancelledPlans.total.count;
    const paymentFailedSubscriptionCount = paymentFailedPlans.total.count;
    const monthlyRecurringRevenue = activePlans.total.monthlyUSD;
    const activeMonthlyAmountUSD = monthlyRecurringRevenue;
    const pausedSubscriptionAmountUSD = pausedPlans.total.monthlyUSD;
    const cancelledSubscriptionAmountUSD = cancelledPlans.total.monthlyUSD;
    const paymentFailedSubscriptionAmountUSD = paymentFailedPlans.total.monthlyUSD;
    const monthlyStoppedAmountUSD = pausedSubscriptionAmountUSD + cancelledSubscriptionAmountUSD;

    const byFrequency = emptyFrequencyRecord(() => ({
      activeCount: 0,
      /** Sum of per-charge amounts of active plans (USD). */
      activeAmountPerChargeUSD: 0,
      /** The same plans as a monthly equivalent  this cadence's share of MRR. */
      activeMonthlyUSD: 0,
      pausedCount: 0,
      cancelledCount: 0,
      paymentFailedCount: 0,
      /** Settled charges in the selected period. */
      paidCount: 0,
      paidAmountUSD: 0,
    }));
    for (const f of RECURRING_FREQUENCIES) {
      const row = byFrequency[f];
      row.activeCount = activePlans.byFrequency[f].count;
      row.activeAmountPerChargeUSD = activePlans.byFrequency[f].amountUSD;
      row.activeMonthlyUSD = activePlans.byFrequency[f].monthlyUSD;
      row.pausedCount = pausedPlans.byFrequency[f].count;
      row.cancelledCount = cancelledPlans.byFrequency[f].count;
      row.paymentFailedCount = paymentFailedPlans.byFrequency[f].count;
      row.paidCount = paidByFrequency[f].count;
      row.paidAmountUSD = paidByFrequency[f].amountUSD;
    }

    const campaignDonationsTotal =
      campaignDonationsSum._sum?.amountUSD ?? campaignDonationsSum._sum?.amount ?? 0;
    const categoryDonationsTotal =
      categoryDonationsSum._sum?.amountUSD ?? categoryDonationsSum._sum?.amount ?? 0;
    const campaignDonationsCount = campaignDonationsSum._count?.id ?? 0;
    const categoryDonationsCount = categoryDonationsSum._count?.id ?? 0;

    const toUSD = (
      rows: {
        amountUSD: number | null;
        amount: number;
        currency: string;
        totalAmount: number;
        teamSupport?: number | null;
        fees?: number | null;
      }[]
    ) =>
      rows.reduce(
        (acc, r) => {
          const usd = donationRowUsdApprox(r);
          // See app/api/admin/stats/route.ts  `|| 1` made an unproratable row contribute
          // `usd * teamSupport` instead of its share. Skip such rows entirely.
          const total = Number(r.totalAmount) || 0;
          if (total > 0) {
            acc.teamSupport += usd * ((r.teamSupport ?? 0) / total);
            acc.fees += usd * ((r.fees ?? 0) / total);
          }
          return acc;
        },
        { teamSupport: 0, fees: 0 }
      );
    const { teamSupport: teamSupportTotal, fees: feesTotal } = toUSD(donationsForSupportFees);

    const recentDonationsList = Array.isArray(recentDonations) ? recentDonations : [];
    const frequencyOf = await loadSubscriptionFrequencies(
      prisma,
      recentDonationsList.map((d) => d.subscriptionId).filter((id): id is string => Boolean(id))
    );
    const recentDonationsFormatted = recentDonationsList.map((d) => ({
      id: d.id,
      amount: d.totalAmount ?? d.amount ?? 0,
      currency: d.currency ?? "USD",
      donorName: d.donor?.name ?? "—",
      type: "MONTHLY" as const,
      frequency: frequencyOf(d.subscriptionId),
      status: d.status,
      campaignTitle: d.items?.[0]?.campaign?.title ?? null,
      categoryName: d.categoryItems?.[0]?.category?.name ?? null,
      createdAt: d.createdAt,
    }));

    const failedTotalAmount = failedTotalResult._sum?.amountUSD ?? 0;
    /* Every retry of one declined renewal is its own failed row, so the count alone read as 72 failures
       when 30-odd plans were behind them. The number of plans is the figure to act on (review, 2026-12-08). */
    const failedSubscriptions = failedSubscriptionRows.filter((row) => row.subscriptionId).length;

    /** All successful subscription charges ever  ignores category/campaign/referral filters */
    const globalSubPaidWhere = { subscriptionId: { not: null }, ...recurringDonationWhere(null), ...PAID_CONTRIBUTING_FILTER };
    const paidRevenueAllTimeUnfiltered = await allTimeSubRevenueCached(async () => {
      const sum = (await prisma.donation.aggregate({ _sum: { amountUSD: true }, where: globalSubPaidWhere }))._sum
        ?.amountUSD ?? 0;
      if (sum !== 0) return sum;
      const n = await prisma.donation.count({ where: globalSubPaidWhere });
      return n > 0 ? await donationUsdSumFallback(globalSubPaidWhere) : 0;
    });

    const body = {
      totalCampaigns,
      totalCategories,
      totalUsers,
      totalDonations,
      paidCount: paidDonationCount,
      failedCount: failedDonationCount,
      failedSubscriptions,
      failedTotalAmount,
      totalAmount,
      allTimeRevenue,
      paidRevenueAllTimeUnfiltered,
      thisMonthRevenue,
      monthlyRecurringRevenue,
      activeMonthlyAmountUSD,
      monthlyStoppedAmountUSD,
      pausedSubscriptionAmountUSD,
      cancelledSubscriptionAmountUSD,
      paymentFailedSubscriptionAmountUSD,
      paymentFailedSubscriptionCount,
      activeMonthlyCount: activeSubscriptionCount,
      pausedSubscriptionCount,
      cancelledSubscriptionCount,
      monthlyStoppedCount: pausedSubscriptionCount + cancelledSubscriptionCount,
      newSubscriptionsInPeriod,
      totalSubscriptionsMatching,
      monthlyCount: paidDonationCount,
      oneTimeCount: 0,
      oneTimeTotalAmount: 0,
      monthlyTotalAmount: totalAmount,
      campaignDonationsTotal,
      categoryDonationsTotal,
      campaignDonationsCount,
      categoryDonationsCount,
      teamSupportTotal,
      feesTotal,
      recentDonations: recentDonationsFormatted,
      frequency: frequency ?? "all",
      byFrequency,
    };
    adminCacheSet("sub-stats", cacheKey, body, 30_000);
    return NextResponse.json(body);
  } catch (error) {
    console.error("Error fetching subscription stats:", error);
    return NextResponse.json(
      {
        error: "Failed to fetch subscription statistics",
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
