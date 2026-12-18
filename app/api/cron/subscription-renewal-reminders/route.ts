import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorizationValid } from "@/lib/communication/cron-auth";
import { runSubscriptionRenewalReminders } from "@/lib/events/subscription-renewal-upcoming";
import { writeAuditLog } from "@/lib/audit-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Daily evaluation of the SUBSCRIPTION_RENEWAL_UPCOMING trigger ("your donation renews soon").
 *
 * Does nothing at all unless an enabled SUBSCRIPTION_RENEWAL_UPCOMING MessageTrigger exists  the
 * dashboard checkbox is the on/off switch. Requires the same CRON_SECRET bearer token as the other
 * protected cron routes; Vercel Cron sends it automatically once CRON_SECRET is set on the project.
 *
 * `?dryRun=1` reports who would be reminded without contacting any provider  for verifying the
 * configuration before switching the trigger on.
 */
export async function GET(request: NextRequest) {
  if (!isCronAuthorizationValid(request.headers.get("authorization"))) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const dryRun = request.nextUrl.searchParams.get("dryRun") === "1";

  try {
    const summary = await runSubscriptionRenewalReminders({ actorRole: "SYSTEM", dryRun });
    return NextResponse.json(summary);
  } catch (error) {
    console.error("subscription-renewal-reminders cron failed", error);
    await writeAuditLog({
      actorRole: "SYSTEM",
      action: "SUBSCRIPTION_RENEWAL_REMINDERS_FAILED",
      messageAr: "فشل تشغيل تذكير تجديد الاشتراك",
      messageEn: "Subscription renewal reminder cron run failed",
      entityType: "MessageTrigger",
      metadata: { externalCall: false },
      stream: "TEAM",
    }).catch(() => {});
    return NextResponse.json({ ok: false, error: "run failed" }, { status: 500 });
  }
}
