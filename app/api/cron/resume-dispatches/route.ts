import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorizationValid } from "@/lib/communication/cron-auth";
import { resumeApprovedGifts } from "@/lib/donations/resume-approved-gifts";
import { resumeStaleDispatches } from "@/lib/events/resume-stale-dispatches";
import { resumeMissingConversions } from "@/lib/tracking/resume-missing-conversions";
import { writeAuditLog } from "@/lib/audit-log";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Re-sends receipts and donor messages whose dispatch was cut off (`resumeStaleDispatches`), and the
 *  ad-platform conversions a paid donation still owes (`resumeMissingConversions`). */
export async function GET(request: NextRequest) {
  if (!isCronAuthorizationValid(request.headers.get("authorization"))) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await resumeStaleDispatches();
    const gifts = await resumeApprovedGifts();
    // Its own guard: a conversion failure must not turn a completed receipt sweep into a 500.
    const conversions = await resumeMissingConversions().catch((error) => { console.error("[cron/resume-dispatches] conversions failed:", error); return null; });

    // A donation whose conversions never sent, and whose paidAt is now older than the 6-day
    // retry window, will never be retried by this sweep again (background audit, 2026-12-14:
    // this used to be silent). Surfaced every run, same as reconcile-donations' staleUnconfirmed
    // alert, since nothing here ever resolves it automatically.
    // At most one alert per 12 hours: the report covers the last 24 hours of aged-out donations, so
    // every one is still listed in some alert, but a 5-minute cron no longer repeats it 288 times a day.
    const alertedRecently = conversions && conversions.agedOut.length > 0
      ? await prisma.auditLog.findFirst({ where: { action: "CONVERSIONS_PERMANENTLY_MISSED", createdAt: { gte: new Date(Date.now() - 12 * 60 * 60_000) } }, select: { id: true } }).catch(() => null)
      : null;
    if (conversions && conversions.agedOut.length > 0 && !alertedRecently) {
      const oldestDays = Math.max(...conversions.agedOut.map((row) => row.ageDays));
      await writeAuditLog({
        actorRole: "SYSTEM",
        action: "CONVERSIONS_PERMANENTLY_MISSED",
        messageAr: `${conversions.agedOut.length} تبرع تجاوز 6 أيام منذ الدفع دون إرسال حدث التتبع للإعلانات (ميتا)، ولن تتم إعادة المحاولة تلقائيًا بعد الآن (الأقدم منذ ${oldestDays} يوم)`,
        messageEn: `${conversions.agedOut.length} paid donation(s) passed the 6-day retry window with their ad-tracking conversion (Meta) still unsent, and will no longer be retried automatically (oldest ${oldestDays}d)`,
        entityType: "Donation",
        metadata: { externalCall: true, donationIds: conversions.agedOut.map((r) => r.donationId) },
        stream: "TEAM",
      }).catch(() => {});
    }

    return NextResponse.json({ ok: true, ...result, gifts, conversions });
  } catch (error) {
    console.error("[cron/resume-dispatches] failed:", error);
    return NextResponse.json({ ok: false, error: "run failed" }, { status: 500 });
  }
}
