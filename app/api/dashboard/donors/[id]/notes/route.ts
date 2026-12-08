import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import { prisma } from "@/lib/prisma";
import { writeAuditLog } from "@/lib/audit-log";
import { cleanDonorNote } from "@/lib/dashboard/donor-file-notes";

export const dynamic = "force-dynamic";
const ID = /^[a-f0-9]{24}$/i;
const headers = { "Cache-Control": "private, no-store" };

/** The team's notes on one donor, newest first, with what the team changed on the file itself. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  const denied = requireAdminOrDashboardPermission(session, "donors");
  if (denied) return denied;
  const { id } = await params;
  if (!ID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const [notes, activity] = await Promise.all([
    prisma.donorNote.findMany({ where: { userId: id, deletedAt: null }, orderBy: { createdAt: "desc" }, take: 200,
      select: { id: true, authorId: true, authorName: true, body: true, createdAt: true } }),
    prisma.auditLog.findMany({ where: { entityType: "User", entityId: id }, orderBy: { createdAt: "desc" }, take: 50,
      select: { id: true, createdAt: true, actorName: true, action: true, messageAr: true, messageEn: true } }).catch(() => []),
  ]);
  const viewer = session!.user;
  return NextResponse.json({
    notes: notes.map((note) => ({ ...note, canDelete: viewer.role === "ADMIN" || note.authorId === viewer.id })),
    activity,
  }, { headers });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  const denied = requireAdminOrDashboardPermission(session, "donors");
  if (denied) return denied;
  const { id } = await params;
  if (!ID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = cleanDonorNote(((await request.json().catch(() => null)) as { body?: unknown } | null)?.body);
  if (!body) return NextResponse.json({ error: "EMPTY_NOTE" }, { status: 400 });
  const donor = await prisma.user.findUnique({ where: { id }, select: { role: true } });
  if (!donor || donor.role !== "DONOR") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const viewer = session!.user;
  const note = await prisma.donorNote.create({
    data: { userId: id, authorId: viewer.id, authorName: viewer.name ?? null, body },
    select: { id: true, authorId: true, authorName: true, body: true, createdAt: true },
  });
  await writeAuditLog({ actorId: viewer.id, actorName: viewer.name, actorRole: viewer.role ?? "STAFF", action: "DONOR_NOTE_ADDED",
    messageAr: "أضاف ملاحظة على ملف المتبرع", messageEn: "Added a note to the donor file", entityType: "User", entityId: id, stream: "TEAM" });
  return NextResponse.json({ note: { ...note, canDelete: true } }, { headers });
}

/** Removes a note from the file. The row stays (marked deleted) so the log entry still has something behind it. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  const denied = requireAdminOrDashboardPermission(session, "donors");
  if (denied) return denied;
  const { id } = await params;
  const noteId = request.nextUrl.searchParams.get("noteId") ?? "";
  if (!ID.test(id) || !ID.test(noteId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const viewer = session!.user;
  const removed = await prisma.donorNote.updateMany({
    where: { id: noteId, userId: id, deletedAt: null, ...(viewer.role === "ADMIN" ? {} : { authorId: viewer.id }) },
    data: { deletedAt: new Date() },
  });
  if (removed.count !== 1) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await writeAuditLog({ actorId: viewer.id, actorName: viewer.name, actorRole: viewer.role ?? "STAFF", action: "DONOR_NOTE_REMOVED",
    messageAr: "حذف ملاحظة من ملف المتبرع", messageEn: "Removed a note from the donor file", entityType: "User", entityId: id, stream: "TEAM" });
  return NextResponse.json({ ok: true }, { headers });
}
