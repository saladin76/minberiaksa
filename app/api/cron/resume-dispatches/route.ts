import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorizationValid } from "@/lib/communication/cron-auth";
import { resumeApprovedGifts } from "@/lib/donations/resume-approved-gifts";
import { resumeStaleDispatches } from "@/lib/events/resume-stale-dispatches";
import { resumeMissingConversions } from "@/lib/tracking/resume-missing-conversions";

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
    return NextResponse.json({ ok: true, ...result, gifts, conversions });
  } catch (error) {
    console.error("[cron/resume-dispatches] failed:", error);
    return NextResponse.json({ ok: false, error: "run failed" }, { status: 500 });
  }
}
