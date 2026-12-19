import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import { prisma } from "@/lib/prisma";
import { classifyRecurringDecline, type RecurringDeclineKind } from "@/lib/donations/recurring-schedule";
import { loadSubscriptionFrequencies } from "@/lib/dashboard/recurring-frequency-filter";

export const dynamic = "force-dynamic";

/**
 * Read-only report for the "why are recurring renewals failing" investigation (2026-12-18/19):
 *   1. How FAILED recurring-renewal attempts break down by decline code and kind
 *      (hard / security / merchant / soft  see classifyRecurringDecline).
 *   2. Every subscription the scheduler has already given up on (PAYMENT_FAILED), for manual
 *      donor outreach, with its last known decline code and attempt count.
 *
 * Ledger reads only  never invokes a cron or a payment provider, never writes anything. Mirrors
 * /api/admin/subscriptions/health's safety contract.
 */
export async function GET(request: Request) {
  const denied = requireAdminOrDashboardPermission(await getServerSession(authOptions), "monthly");
  if (denied) return denied;

  const url = new URL(request.url);
  const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 90, 1), 365);
  const since = new Date(Date.now() - days * 86400000);

  try {
    // 1) Decline-code distribution over failed recurring-renewal attempts (never the first,
    // signup charge  billingReason "subscription_cycle" or a RecurringSale txn type only).
    // Excludes "subscription_test_cycle" rehearsal rows (lib/donations/recurring-rehearsal.ts),
    // which also carry providerTxnType "RecurringSale" and would otherwise pollute a production
    // distribution with synthetic test declines  same exclusion renewalEvidence() applies.
    // Filtering out the test-cycle rows in JS (not via a Prisma `not` filter) deliberately: on this
    // Mongo connector, `{ not: "X" }` on an optional field can exclude null/missing values too (the
    // bot review caught this), which would silently drop every legitimate row whose billingReason
    // was never set. Mirrors how renewalEvidence() does the same check.
    const FAILED_ROWS_LIMIT = 20000;
    const rawFailedRows = await prisma.donation.findMany({
      where: {
        createdAt: { gte: since },
        subscriptionId: { not: null },
        status: "FAILED",
        providerTxnResult: "Failed",
        OR: [{ billingReason: "subscription_cycle" }, { providerTxnType: "RecurringSale" }],
      },
      select: { providerProcReturnCode: true, providerErrorMessage: true, provider: true, amount: true, currency: true, billingReason: true },
      take: FAILED_ROWS_LIMIT,
    });
    const declineScanTruncated = rawFailedRows.length >= FAILED_ROWS_LIMIT;
    const failedRows = rawFailedRows.filter((row) => row.billingReason !== "subscription_test_cycle");

    const byCode = new Map<string, { code: string; kind: RecurringDeclineKind; count: number; providers: Set<string> }>();
    for (const row of failedRows) {
      const code = (row.providerProcReturnCode || "UNKNOWN").trim() || "UNKNOWN";
      const kind = code === "UNKNOWN" ? "soft" : classifyRecurringDecline(code, row.providerErrorMessage || "");
      const entry = byCode.get(code) || { code, kind, count: 0, providers: new Set<string>() };
      entry.count += 1;
      entry.providers.add(row.provider || "UNKNOWN");
      byCode.set(code, entry);
    }
    const declineCodes = [...byCode.values()]
      .map((e) => ({ code: e.code, kind: e.kind, count: e.count, providers: [...e.providers] }))
      .sort((a, b) => b.count - a.count);
    const byKind = declineCodes.reduce<Record<string, number>>((acc, e) => {
      acc[e.kind] = (acc[e.kind] || 0) + e.count;
      return acc;
    }, {});

    // 2) Subscriptions already stopped by the scheduler (PAYMENT_FAILED)  for manual outreach.
    const STOPPED_LIMIT = 2000;
    const stopped = await prisma.subscription.findMany({
      where: { status: "PAYMENT_FAILED" },
      select: {
        id: true, amount: true, currency: true, provider: true, chargeAttempts: true, lastChargeError: true,
        lastBillingDate: true, nextBillingDate: true,
        donor: { select: { id: true, email: true, name: true, phone: true } },
      },
      orderBy: { lastBillingDate: "desc" },
      take: STOPPED_LIMIT,
    });
    const stoppedTruncated = stopped.length >= STOPPED_LIMIT;
    const frequencyOf = await loadSubscriptionFrequencies(prisma, stopped.map((s) => s.id));

    // Last FAILED donation per stopped subscription, for its decline code. groupBy's per-subscription
    // max(createdAt), then one lookup for the exact rows at those timestamps  accurate regardless of
    // how many failed attempts exist overall (a flat take-N over all of them, ordered globally, could
    // let a handful of subscriptions with many recent failures crowd out an older subscription's own
    // most recent one, reporting it as null).
    const subIds = stopped.map((s) => s.id);
    const lastFailedByPlan = new Map<string, string | null>();
    if (subIds.length) {
      const latestPerPlan = await prisma.donation.groupBy({
        by: ["subscriptionId"],
        where: { subscriptionId: { in: subIds }, status: "FAILED" },
        _max: { createdAt: true },
      });
      const pairs = latestPerPlan
        .filter((g): g is typeof g & { subscriptionId: string; _max: { createdAt: Date } } => Boolean(g.subscriptionId && g._max.createdAt))
        .map((g) => ({ subscriptionId: g.subscriptionId, createdAt: g._max.createdAt }));
      if (pairs.length) {
        const rows = await prisma.donation.findMany({
          where: { OR: pairs.map((p) => ({ subscriptionId: p.subscriptionId, createdAt: p.createdAt })) },
          select: { subscriptionId: true, providerProcReturnCode: true, createdAt: true },
        });
        for (const row of rows) {
          if (row.subscriptionId && !lastFailedByPlan.has(row.subscriptionId)) {
            lastFailedByPlan.set(row.subscriptionId, row.providerProcReturnCode || null);
          }
        }
      }
    }

    const stoppedSubscriptions = stopped.map((s) => ({
      subscriptionId: s.id,
      donorId: s.donor.id,
      donorEmail: s.donor.email,
      donorName: s.donor.name,
      donorPhone: s.donor.phone,
      amount: s.amount,
      currency: s.currency,
      provider: s.provider,
      frequency: frequencyOf(s.id),
      chargeAttempts: s.chargeAttempts,
      lastChargeError: s.lastChargeError,
      lastBillingDate: s.lastBillingDate,
      lastDeclineCode: lastFailedByPlan.get(s.id) ?? null,
    }));

    return NextResponse.json({
      readOnly: true,
      since: since.toISOString(),
      days,
      attemptsScanned: failedRows.length,
      declineScanTruncated,
      declineCodes,
      byKind,
      stoppedSubscriptionsCount: stoppedSubscriptions.length,
      stoppedTruncated,
      stoppedSubscriptions,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("decline-report failed", error);
    return NextResponse.json({ error: "DECLINE_REPORT_UNAVAILABLE" }, { status: 503 });
  }
}
