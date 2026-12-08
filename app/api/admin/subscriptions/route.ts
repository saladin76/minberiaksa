import { ACTIVATING_DONATION_WHERE, subscriptionLifecycle, subscriptionLifecycleWhere } from "@/lib/donations/subscription-lifecycle";
import { recurringReadiness } from "@/lib/donations/recurring-readiness";
import { subscriptionReductionEligibility } from "@/lib/donations/subscription-reduction-policy";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import {
  loadSubscriptionFrequencies,
  monthlyEquivalent,
  parseFrequencyParam,
  subscriptionFrequencyWhere,
} from "@/lib/dashboard/recurring-frequency-filter";

/** GET /api/admin/subscriptions  paginated list for dashboard (status, cadence, category, campaign, user) */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const denied = requireAdminOrDashboardPermission(session, "monthly");
    if (denied) return denied;

    const sp = request.nextUrl.searchParams;
    const statusParam = (sp.get("status") || "ACTIVE").toUpperCase();
    const categoryId = sp.get("categoryId");
    const campaignId = sp.get("campaignId");
    const userId = sp.get("userId");
    const subscriptionId = sp.get("subscriptionId");
    if (subscriptionId && !/^[a-f0-9]{24}$/i.test(subscriptionId)) return NextResponse.json({ error: "INVALID_SUBSCRIPTION_ID" }, { status: 400 });
    const search = sp.get("search")?.trim();
    const referralIdParam = sp.get("referralId");
    const frequency = parseFrequencyParam(sp.get("frequency"));
    const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);
    const limit = Math.min(Math.max(1, parseInt(sp.get("limit") || "10", 10) || 10), 100);
    const sortBy = sp.get("sortBy") === "amount" ? "amount" : "date";
    const sortOrder = sp.get("sortOrder") === "asc" ? "asc" : "desc";

    if (referralIdParam) {
      const ref = await prisma.referral.findUnique({ where: { id: referralIdParam }, select: { id: true } });
      if (!ref) {
        return NextResponse.json({ error: "Referral not found" }, { status: 404 });
      }
    }

    const where: Prisma.SubscriptionWhereInput = {};
    if (subscriptionId) where.id = subscriptionId;

    if (referralIdParam) {
      where.referralId = referralIdParam;
    }

    const allowedStatuses = ["ALL", "ACTIVE", "PAUSED", "CANCELLED", "PAYMENT_FAILED", "AWAITING_FIRST_PAYMENT"];
    if (!allowedStatuses.includes(statusParam)) return NextResponse.json({ error: "INVALID_STATUS" }, { status: 400 });
    where.AND = [subscriptionLifecycleWhere(statusParam)];

    if (userId && userId !== "all") {
      where.donorId = userId;
    }

    if (campaignId && campaignId !== "all") {
      where.items = { some: { campaignId } };
    } else if (categoryId && categoryId !== "all") {
      where.OR = [
        { items: { some: { campaign: { categoryIds: { has: categoryId } } } } },
        { categoryItems: { some: { categoryId } } },
      ];
    }

    /* Ramadan schedules live on the Ramadan page, not among recurring plans. One is still returned when it is
       asked for by id (a donor's request links straight to it), and it is then marked for what it is. */
    if (!sp.get("subscriptionId")) where.AND = [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), { NOT: { frequency: "RAMADAN" } }];

    // Free-text donor search (name OR email). Goes through AND rather than a second
    // top-level OR, because the category branch above may already own `where.OR` 
    // assigning it twice would silently drop the category filter.
    if (search) {
      const existingAnd = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
      where.AND = [
        ...existingAnd,
        {
          donor: {
            is: {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
              ],
            },
          },
        },
      ];
    }

    // Cadence goes through AND for the same reason as the search: the category branch may own
    // `where.OR`, and the MONTHLY filter (which also matches legacy field-less plans) is a NOT.
    if (frequency) {
      const existingAnd = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
      where.AND = [...existingAnd, subscriptionFrequencyWhere(frequency)];
    }

    const skip = (page - 1) * limit;

    const orderBy: Prisma.SubscriptionOrderByWithRelationInput =
      sortBy === "amount"
        ? { amountUSD: sortOrder }
        : { createdAt: sortOrder };

    const [total, rows] = await Promise.all([
      prisma.subscription.count({ where }),
      prisma.subscription.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        select: {
          id: true,
          status: true,
          amount: true,
          amountUSD: true,
          currency: true,
          createdAt: true,
          nextBillingDate: true,
          lastBillingDate: true,
          donations: { where: ACTIVATING_DONATION_WHERE, select: { id: true }, take: 1 },
          provider: true, paymentCardId: true, paypalVaultId: true, stripeSubscriptionId: true, payforToken: true,
          amountChangeLock: true, billingLeaseUntil: true, chargeAttempts: true, lastChargeError: true,
          donor: {
            select: {
              id: true,
              name: true,
              email: true,
              countryCode: true,
              countryName: true,
            },
          },
          referral: { select: { id: true, code: true } },
          items: { select: { campaign: { select: { id: true, title: true } } } },
          categoryItems: { select: { category: { select: { id: true, name: true } } } },
        },
      }),
    ]);

    // Read through the legacy-safe lookup rather than selecting `frequency`: plans from before
    // the field existed have none, and they are monthly.
    const ramadanIds = new Set(sp.get("subscriptionId")
      ? (await prisma.subscription.findMany({ where: { id: { in: rows.map((s) => s.id) }, frequency: "RAMADAN" }, select: { id: true } }).catch(() => [])).map((r) => r.id)
      : []);
    const frequencyOf = await loadSubscriptionFrequencies(
      prisma,
      rows.map((s) => s.id)
    );

    const subscriptions = rows.map((s) => {
      const frequency = frequencyOf(s.id);
      return {
        id: s.id,
        status: s.status,
        lifecycle: subscriptionLifecycle({ ...s, hasPaidDonation: s.donations.length > 0 }),
        amount: s.amount,
        amountUSD: s.amountUSD,
        /** The plan's per-charge USD amount on a monthly scale (daily ×30.44, Friday ×4.35). */
        monthlyEquivalentUSD:
          s.amountUSD != null ? Number(monthlyEquivalent(s.amountUSD, frequency).toFixed(2)) : null,
        currency: s.currency,
        createdAt: s.createdAt,
        frequency,
        nextBillingDate: s.nextBillingDate,
        lastBillingDate: s.lastBillingDate,
        provider: s.provider || "STRIPE",
        billingReadiness: recurringReadiness({ ...s, hasPaidDonation: s.donations.length > 0 }),
        kind: ramadanIds.has(s.id) ? "RAMADAN" : "RECURRING",
        reductionEligibility: ramadanIds.has(s.id) ? { allowed: false, reason: "PLAN_INACTIVE" as const, nextBillingDate: s.nextBillingDate?.toISOString() ?? null, chargeAttempts: s.chargeAttempts ?? 0, checkedAt: new Date().toISOString() } : subscriptionReductionEligibility({ ...s, frequency }),
        chargeAttempts: s.chargeAttempts,
        lastChargeError: s.lastChargeError,
        donor: s.donor,
        referral: s.referral ? { id: s.referral.id, code: s.referral.code } : null,
        campaigns: s.items.map((i) => ({ id: i.campaign.id, title: i.campaign.title })),
        categories: s.categoryItems.map((c) => ({ id: c.category.id, name: c.category.name })),
      };
    });

    return NextResponse.json({
      subscriptions,
      pagination: { total, page, limit, pages: Math.ceil(total / limit) || 1 },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Error listing subscriptions:", error);
    return NextResponse.json(
      { error: "Failed to list subscriptions", details: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
