import { NextRequest, NextResponse } from "next/server";
import { runDueCampaigns } from "@/lib/communication/campaign-send-executor";
import { recoverStuckRenderedDeliveries } from "@/lib/communication/delivery-retry-service";
import { writeAuditLog } from "@/lib/audit-log";
import { SCHEDULER_RUN_ACTION, SCHEDULER_RUN_FAILED_ACTION } from "@/lib/communication/scheduler-status";
import { isCronAuthorizationValid } from "@/lib/communication/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!isCronAuthorizationValid(request.headers.get("authorization"))) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  // A mid-batch process kill can strand a delivery at RENDERED forever (never resent, never
  // retryable  see recoverStuckRenderedDeliveries' own comment). This sweep is independent of
  // campaign sending and must never block or be blocked by it, so it runs in its own try/catch
  // before the campaign tick and a failure here is only logged, never thrown.
  let stuckRecovered = 0;
  try {
    const sweep = await recoverStuckRenderedDeliveries();
    stuckRecovered = sweep.recovered.length;
  } catch (error) {
    console.error("communication-run-due: stuck-RENDERED sweep failed", error);
  }

  try {
    // Due schedules first, then campaigns still mid-walk  see `runDueCampaigns`.
    // The cron runs every minute. Keep each invocation intentionally small so provider/network
    // latency cannot push the function into Vercel's 300-second hard timeout; unfinished campaigns
    // remain SENDING and resume safely on the next tick.
    const results = await runDueCampaigns({
      actor: { actorRole: "SYSTEM" },
      max: 4,
      maxBatchesPerCampaign: 1,
    });
    const totals = results.reduce(
      (acc, row) => ({ sent: acc.sent + row.sent, skipped: acc.skipped + row.skipped, failed: acc.failed + row.failed }),
      { sent: 0, skipped: 0, failed: 0 }
    );
    /* Campaigns this tick worked on but did not finish. They are picked up again on the next tick;
       the count is reported so a queue that stops draining is visible instead of silent. */
    const continuing = results.filter((row) => row.hasMore).length;
    await writeAuditLog({
      actorRole: "SYSTEM",
      action: SCHEDULER_RUN_ACTION,
      // Kept on every run  `getSchedulerStatus()` reads these rows to show
      // «آخر تشغيل», so silence would read as a dead cron. They are classified
      // as diagnostics instead, and stay out of the activity view.
      messageAr: results.length
        ? `تشغيل جدولة التواصل  ${results.length} حملة (أُرسل ${totals.sent}، تخطّي ${totals.skipped}، فشل ${totals.failed}${continuing ? `، ${continuing} قيد المتابعة` : ""})${stuckRecovered ? `  واستُعيدت ${stuckRecovered} رسالة كانت عالقة` : ""}`
        : `تشغيل جدولة التواصل  لا حملات مستحقة${stuckRecovered ? `  واستُعيدت ${stuckRecovered} رسالة كانت عالقة` : ""}`,
      messageEn: `Communication scheduler run  ${results.length} campaign(s), ${continuing} still sending${stuckRecovered ? `, ${stuckRecovered} stuck RENDERED delivery(ies) recovered` : ""}`,
      entityType: "CommunicationScheduler",
      metadata: { ran: results.length, continuing, ...totals, stuckRecovered, externalCall: totals.sent > 0 },
      stream: "TEAM",
    });
    return NextResponse.json({ ok: true, ran: results.length, continuing, stuckRecovered, ...totals });
  } catch {
    await writeAuditLog({
      actorRole: "SYSTEM",
      action: SCHEDULER_RUN_FAILED_ACTION,
      messageAr: "فشل تشغيل جدولة التواصل",
      messageEn: "Communication scheduler run failed",
      entityType: "CommunicationScheduler",
      metadata: { externalCall: false },
      stream: "TEAM",
    }).catch(() => {});
    return NextResponse.json({ ok: false, error: "run failed" }, { status: 500 });
  }
}
