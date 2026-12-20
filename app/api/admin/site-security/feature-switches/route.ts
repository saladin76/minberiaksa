import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminSession } from "@/lib/dashboard/api-auth";
import { queueAuditLog, auditActorFromDashboardSession } from "@/lib/audit-log";
import { readFeatureSwitches, writeFeatureSwitch } from "@/lib/site-security/feature-switches";
import { isFeatureKey, type FeatureKey } from "@/lib/site-security/feature-switches-policy";

export const dynamic = "force-dynamic";

const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** What each switch is called in the audit trail, so the log reads in Arabic like the rest. */
const AUDIT_NAME: Record<FeatureKey, string> = {
  recurringDonations: "التبرع الدوري الجديد",
  guestCardDonations: "التبرع بالبطاقة بدون تسجيل دخول",
  bankTransfer: "التحويل البنكي",
  paypal: "الدفع عبر PayPal",
};

export async function GET() {
  const session = await getServerSession(authOptions);
  const denied = requireAdminSession(session);
  if (denied) return denied;
  return reply(await readFeatureSwitches());
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  const denied = requireAdminSession(session);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as
    | { key?: unknown; enabled?: unknown; reason?: unknown }
    | null;
  if (!isFeatureKey(body?.key) || typeof body?.enabled !== "boolean") {
    return reply({ error: "INVALID_REQUEST" }, 400);
  }
  const key = body.key;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  /* Closing a channel costs donations, so it is never a bare click: the admin
     says why, and the reason is shown beside the switch and kept in the audit
     log. Re-opening needs no reason  going back to normal explains itself. */
  if (!body.enabled && reason.length < 3) return reply({ error: "REASON_REQUIRED" }, 400);

  const by = session?.user?.email || session?.user?.name || "admin";
  try {
    const switches = await writeFeatureSwitch(key, body.enabled, by, reason || null);
    queueAuditLog({
      ...auditActorFromDashboardSession(session!),
      action: body.enabled ? "SITE_FEATURE_ENABLED" : "SITE_FEATURE_DISABLED",
      entityType: "SiteFeatureSwitches",
      entityId: key,
      messageAr: body.enabled
        ? `إعادة تشغيل: ${AUDIT_NAME[key]}`
        : `إيقاف: ${AUDIT_NAME[key]} — ${reason}`,
      metadata: { key, enabled: body.enabled, reason: reason || null },
    });
    return reply(switches);
  } catch {
    return reply({ error: "FEATURE_SWITCH_WRITE_FAILED" }, 503);
  }
}
