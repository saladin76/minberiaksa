import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import { auditActorFromDashboardSession, writeAuditLog } from "@/lib/audit-log";
import { ramadanLandingSettingsSchema } from "@/lib/minbar/ramadan-landing-settings-validation";
import {
  readRamadanLandingSettings,
  ramadanLandingProjectOptions,
  saveRamadanLandingSettings,
  RamadanLandingSettingsConflict,
  RamadanLandingProjectUnavailable,
} from "@/lib/minbar/ramadan-landing-settings-service";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  const session = await getServerSession(authOptions), denied = requireAdminOrDashboardPermission(session, "monthly");
  if (denied) return denied;
  try {
    const [document, projects] = await Promise.all([readRamadanLandingSettings(), ramadanLandingProjectOptions()]);
    return NextResponse.json({ ...document, projects }, { headers });
  } catch { return NextResponse.json({ error: "تعذر تحميل إعدادات صفحة رمضان" }, { status: 503, headers }); }
}

export async function PUT(request: NextRequest) {
  const session = await getServerSession(authOptions), denied = requireAdminOrDashboardPermission(session, "monthly");
  if (denied) return denied;
  const body = z.object({ revision: z.string().uuid().nullable(), settings: ramadanLandingSettingsSchema }).strict().safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message || "بيانات غير صالحة" }, { status: 400, headers });
  try {
    const before = await readRamadanLandingSettings().catch(() => null);
    const saved = await saveRamadanLandingSettings(body.data.settings, body.data.revision);
    const s = saved.settings;
    await writeAuditLog({
      ...auditActorFromDashboardSession(session!), stream: "TEAM", action: "ramadan-landing.settings.update", entityType: "RecurringPageSettings", entityId: "ramadan-landing",
      messageAr: s.enabled !== before?.settings.enabled ? (s.enabled ? "تفعيل صفحة رمضان" : "إيقاف صفحة رمضان") : "تحديث إعدادات صفحة رمضان",
      messageEn: "Updated Ramadan landing page settings",
      metadata: { enabled: s.enabled, projects: s.projects.length, linkedDoors: s.doors.filter((d) => d.projectId).length, quickAmounts: s.quickAmounts, zakatFitrPerPerson: s.zakatFitrPerPerson },
    });
    return NextResponse.json(saved, { headers });
  } catch (error) {
    const conflict = error instanceof RamadanLandingSettingsConflict, unavailable = error instanceof RamadanLandingProjectUnavailable;
    return NextResponse.json({ error: conflict ? "تغيرت الإعدادات لدى مسؤول آخر. أعد تحميلها قبل الحفظ." : unavailable ? "بعض المشاريع لم تعد منشورة. راجع اختياراتك قبل الحفظ." : "تعذر حفظ إعدادات صفحة رمضان" }, { status: conflict || unavailable ? 409 : 503, headers });
  }
}
