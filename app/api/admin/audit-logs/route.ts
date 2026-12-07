import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "../../auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const denied = requireAdminOrDashboardPermission(session, "logs");
    if (denied) return denied;

    const { searchParams } = new URL(request.url);
    const stream = searchParams.get("stream");
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(
      parseInt(searchParams.get("limit") || "100", 10) || 100,
      500
    );
    const skip = (page - 1) * limit;
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");

    // This page answers "who did what". Rows written by cron jobs and server
    // pipelines carry `actorRole: "SYSTEM"` and no actor  the scheduler
    // heartbeat, Meta CAPI tracing, automatic-message dispatch, webhook
    // reconciliation. They are excluded wholesale rather than by an action
    // deny-list, so a new automated writer can never leak into this view by
    // simply not being on the list.
    //
    // The rows are NOT deleted: `getSchedulerStatus()` reads the heartbeat to
    // show «آخر تشغيل», and the marketing conversion dashboard falls back to the
    // CAPI rows when the ConversionEvent collection is empty.
    const where: Record<string, unknown> = { actorRole: { not: "SYSTEM" } };
    if (stream === "TEAM") where.stream = "TEAM";
    // What donors do on the public site is filed under SITE; the donors tab showed two rows in a hundred without it.
    if (stream === "DONOR") where.stream = { in: ["DONOR", "SITE"] };
    // Searched in the database: the page used to filter only the hundred rows it had loaded.
    const q = (searchParams.get("q") || "").trim().slice(0, 80);
    if (q) where.OR = [{ actorName: { contains: q, mode: "insensitive" } }, { messageAr: { contains: q, mode: "insensitive" } }, { messageEn: { contains: q, mode: "insensitive" } }];
    if (dateFrom || dateTo) {
      where.createdAt = {
        ...(dateFrom ? { gte: new Date(dateFrom) } : {}),
        ...(dateTo ? { lte: new Date(dateTo) } : {}),
      };
    }

    if (searchParams.get("format") === "csv") {
      const rows = await prisma.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, take: 5000, select: { createdAt: true, actorName: true, actorRole: true, stream: true, action: true, messageAr: true } });
      // A cell starting with = + - @ is text, never a formula, when the file is opened in a spreadsheet.
      const cell = (v: unknown) => { const t = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };
      const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Istanbul", dateStyle: "short", timeStyle: "medium" });
      const lines = [["time (Istanbul)", "name", "role", "stream", "action", "description"].map(cell).join(","), ...rows.map((r) => [when.format(r.createdAt), r.actorName, r.actorRole, r.stream, r.action, r.messageAr].map(cell).join(","))];
      return new NextResponse("\uFEFF" + lines.join("\r\n"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="activity-log-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "private, no-store" } });
    }

    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.auditLog.count({ where }),
    ]);

    return NextResponse.json({
      logs: items,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (e) {
    console.error("audit-logs GET", e);
    return NextResponse.json({ error: "Failed to fetch logs" }, { status: 500 });
  }
}
