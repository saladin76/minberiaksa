import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import { prisma } from "@/lib/prisma";
import { ramadanStats } from "@/lib/minbar/ramadan-stats";
import { readRamadanSettings } from "@/lib/minbar/ramadan-settings-service";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

/** Results of Ramadan scheduling for the dashboard (permission "monthly", as the settings). */
export async function GET() {
  const session = await getServerSession(authOptions), denied = requireAdminOrDashboardPermission(session, "monthly");
  if (denied) return denied;
  try {
    await prisma.subscription.updateMany({ where: { frequency: "RAMADAN", status: "ACTIVE", createdAt: { lt: new Date(Date.now() - 3_600_000) }, OR: [{ paymentCardId: null }, { paymentCardId: { isSet: false } }] }, data: { status: "CANCELLED" } }).catch(() => {});
    const rows = await prisma.subscription.findMany({ where: { frequency: "RAMADAN" }, select: { id: true, status: true, paymentCardId: true, createdAt: true, donorId: true, scheduleRule: true }, orderBy: { createdAt: "desc" }, take: 5000 });
    const plans = rows.map((r) => ({ id: r.id, status: r.status, hasCard: Boolean(r.paymentCardId), createdAt: r.createdAt, donorId: r.donorId, scheduleRule: r.scheduleRule }));
    const [donations, { settings }] = await Promise.all([
      plans.length ? prisma.donation.findMany({ where: { subscriptionId: { in: plans.map((p) => p.id) } }, select: { subscriptionId: true, status: true, amountUSD: true, billingReason: true, createdAt: true, items: { select: { campaignId: true, amountUSD: true } } } }) : Promise.resolve([]),
      readRamadanSettings(),
    ]);
    const stats = ramadanStats(plans, donations, settings.startDate);
    const recent = plans.slice(0, 20);
    const donorIds = [...new Set(recent.map((p) => p.donorId).filter((id): id is string => Boolean(id)))];
    const projectIds = [...new Set([...stats.projects.map((p) => p.id), ...stats.collectedByProject.map((p) => p.id)])];
    const [donors, campaigns] = await Promise.all([
      donorIds.length ? prisma.user.findMany({ where: { id: { in: donorIds } }, select: { id: true, name: true, email: true } }) : [],
      projectIds.length ? prisma.campaign.findMany({ where: { id: { in: projectIds } }, select: { id: true, title: true } }) : [],
    ]);
    const donorById = new Map(donors.map((d) => [d.id, d])), titleById = new Map(campaigns.map((c) => [c.id, c.title]));
    // One row per project, expected alongside what was actually collected  the dashboard shows
    // them side by side rather than reconciling two separate lists itself (owner, 2026-12-11).
    const collectedById = new Map(stats.collectedByProject.map((p) => [p.id, p.total]));
    const projects = projectIds
      .map((id) => ({ id, title: titleById.get(id) ?? null, total: stats.projects.find((p) => p.id === id)?.total ?? 0, collected: collectedById.get(id) ?? 0 }))
      .sort((a, b) => b.total - a.total);
    return NextResponse.json({
      stats: { ...stats, projects },
      recent: recent.map((p) => {
        const rule = (p.scheduleRule ?? {}) as { days?: { amount: number }[]; slot?: string };
        const days = Array.isArray(rule.days) ? rule.days : [];
        const donor = p.donorId ? donorById.get(p.donorId) : null;
        return { id: p.id, createdAt: p.createdAt, donor: donor?.name || donor?.email || null, days: days.length, total: Math.round(days.reduce((s, d) => s + (Number(d.amount) || 0), 0) * 100) / 100, slot: rule.slot === "fajr" ? "fajr" : "maghrib", state: p.hasCard ? (p.status === "ACTIVE" ? "confirmed" : p.status === "PAYMENT_FAILED" ? "stopped" : "ended") : p.status === "ACTIVE" ? "awaitingCard" : "abandoned" };
      }),
    }, { headers });
  } catch { return NextResponse.json({ error: "تعذر تحميل نتائج جدولة رمضان" }, { status: 503, headers }); }
}
