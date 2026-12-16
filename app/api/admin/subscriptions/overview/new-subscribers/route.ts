import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { prisma } from "@/lib/prisma";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import { adminCacheGet, adminCacheKey, adminCacheSet, isFreshRequest } from "@/lib/dashboard/admin-response-cache";
import { loadSubscriptionFrequencies, parseFrequencyParam, subscriptionFrequencyWhere } from "@/lib/dashboard/recurring-frequency-filter";
import { subscriptionLifecycleWhere } from "@/lib/donations/subscription-lifecycle";
import { recurringCalendarMonth } from "@/lib/dashboard/recurring-calendar";
import { formatIstanbulDateKey } from "@/lib/admin/istanbul-calendar";
import { monthSequence, newSubscribersByMonth, type NewPlanRow } from "@/lib/dashboard/new-subscribers";

const MAX_MONTHS = 36;
const MAX_PLANS = 50_000;

/**
 * GET /api/admin/subscriptions/overview/new-subscribers
 *
 * Month by month: how many recurring plans were created, how many of them became real subscribers
 * (first payment settled), how many donors are new to recurring giving, and what the new plans are
 * worth per month. `?months=` (1-36, default 12) and `?end=YYYY-MM` (default: this month) choose the
 * window; `frequency`, `categoryId`, `campaignId` narrow it like the rest of the page. Read-only.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const denied = requireAdminOrDashboardPermission(session, "monthly");
    if (denied) return denied;

    const sp = request.nextUrl.searchParams;
    const cacheKey = adminCacheKey(sp);
    if (!isFreshRequest(sp)) {
      const hit = adminCacheGet<unknown>("sub-new-subscribers", cacheKey);
      if (hit) return NextResponse.json(hit);
    }

    const months = Math.min(MAX_MONTHS, Math.max(1, Number.parseInt(sp.get("months") || "12", 10) || 12));
    const endMonth = recurringCalendarMonth(sp.get("end"));
    if (!endMonth) return NextResponse.json({ error: "INVALID_END_MONTH" }, { status: 400 });
    const sequence = monthSequence(endMonth.month, months);
    const first = recurringCalendarMonth(sequence[0]);
    if (!first) return NextResponse.json({ error: "INVALID_END_MONTH" }, { status: 400 });
    const categoryId = sp.get("categoryId");
    const campaignId = sp.get("campaignId");
    const frequency = parseFrequencyParam(sp.get("frequency"));

    // A Ramadan schedule is not a recurring plan (same rule as the stats and list routes).
    const and: Prisma.SubscriptionWhereInput[] = [{ NOT: { frequency: "RAMADAN" } }];
    if (campaignId && campaignId !== "all") and.push({ items: { some: { campaignId } } });
    else if (categoryId && categoryId !== "all") and.push({ OR: [
      { items: { some: { campaign: { categoryIds: { has: categoryId } } } } },
      { categoryItems: { some: { categoryId } } },
    ] });
    if (frequency) and.push(subscriptionFrequencyWhere(frequency));
    const scope: Prisma.SubscriptionWhereInput = { AND: and };
    const inWindow: Prisma.SubscriptionWhereInput = { AND: [scope, { createdAt: { gte: first.startDate, lte: endMonth.endDate } }] };
    const funded = subscriptionLifecycleWhere("ALL");

    const [rows, activatedRows, earlier] = await Promise.all([
      prisma.subscription.findMany({ where: inWindow, select: { id: true, donorId: true, createdAt: true, status: true, amountUSD: true }, orderBy: { createdAt: "asc" }, take: MAX_PLANS }),
      prisma.subscription.findMany({ where: { AND: [inWindow, funded] }, select: { id: true }, take: MAX_PLANS }),
      // Donors who already subscribed before the window: they are not "new".
      prisma.subscription.findMany({ where: { AND: [scope, funded, { createdAt: { lt: first.startDate } }] }, select: { donorId: true }, distinct: ["donorId"], take: MAX_PLANS }),
    ]);
    const frequencyOf = await loadSubscriptionFrequencies(prisma, rows.map((row) => row.id));
    const plans: NewPlanRow[] = rows.map((row) => ({ ...row, frequency: frequencyOf(row.id) }));
    const data = newSubscribersByMonth(
      sequence,
      plans,
      new Set(activatedRows.map((row) => row.id)),
      new Set(earlier.map((row) => row.donorId).filter((id): id is string => Boolean(id))),
    );
    const totals = data.reduce((sum, row) => ({
      created: sum.created + row.created, activated: sum.activated + row.activated, awaitingFirstPayment: sum.awaitingFirstPayment + row.awaitingFirstPayment,
      newDonors: sum.newDonors + row.newDonors, cancelledSince: sum.cancelledSince + row.cancelledSince, monthlyUSD: Number((sum.monthlyUSD + row.monthlyUSD).toFixed(2)),
    }), { created: 0, activated: 0, awaitingFirstPayment: 0, newDonors: 0, cancelledSince: 0, monthlyUSD: 0 });
    const body = {
      months: data,
      totals,
      currentMonth: formatIstanbulDateKey(new Date()).slice(0, 7),
      frequency: frequency ?? "all",
      truncated: rows.length >= MAX_PLANS,
    };
    adminCacheSet("sub-new-subscribers", cacheKey, body, 60_000);
    return NextResponse.json(body);
  } catch (error) {
    console.error("Error fetching new subscribers by month:", error);
    return NextResponse.json({ error: "Failed to fetch new subscribers" }, { status: 500 });
  }
}
