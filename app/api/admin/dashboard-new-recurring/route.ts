import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import { prisma } from "@/lib/prisma";
import { formatIstanbulDateKey, istanbulDateKeysToUtcRange } from "@/lib/admin/istanbul-calendar";

export const dynamic = "force-dynamic";

/**
 * Recurring subscriptions that started this Istanbul calendar month.
 * A subscription counts once its first charge settled (a paid donation with
 * paidAt): a checkout abandoned or declined before any money moved is not a
 * new subscriber. Ramadan schedules are recurring plans too.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  const denied = requireAdminOrDashboardPermission(session, "revenue");
  if (denied) return denied;
  try {
    const now = new Date();
    const today = formatIstanbulDateKey(now);
    const month = today.slice(0, 7);
    const { startDate: monthStart } = istanbulDateKeysToUtcRange(`${month}-01`, today);
    const subs = await prisma.subscription.findMany({ where: { createdAt: { gte: monthStart, lte: now } }, select: { id: true } });
    const ids = subs.map((s) => s.id);
    // Value = each new subscriber's first settled charge in USD (what they actually paid to start).
    const first = new Map<string, number>();
    for (let i = 0; i < ids.length; i += 500) {
      const paid = await prisma.donation.findMany({
        where: { subscriptionId: { in: ids.slice(i, i + 500) }, status: "PAID", paidAt: { not: null } },
        orderBy: { paidAt: "asc" },
        select: { subscriptionId: true, amountUSD: true, totalAmount: true, currency: true },
      });
      for (const row of paid) {
        if (!row.subscriptionId || first.has(row.subscriptionId)) continue;
        const usd = typeof row.amountUSD === "number" && row.amountUSD > 0 ? row.amountUSD : row.currency === "USD" ? row.totalAmount : 0;
        first.set(row.subscriptionId, Number.isFinite(usd) ? usd : 0);
      }
    }
    const count = first.size;
    const amountUSD = Math.round([...first.values()].reduce((sum, value) => sum + value, 0) * 100) / 100;
    return NextResponse.json({ count, amountUSD, created: ids.length, monthKey: month, timeZone: "Europe/Istanbul" }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "SUMMARY_UNAVAILABLE" }, { status: 503 });
  }
}
