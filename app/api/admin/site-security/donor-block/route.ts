import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminSession } from "@/lib/dashboard/api-auth";
import { queueAuditLog, auditActorFromDashboardSession } from "@/lib/audit-log";
import { prisma } from "@/lib/prisma";
import { blockDonor, readDonorBlocks, unblockDonor } from "@/lib/site-security/donor-block";

export const dynamic = "force-dynamic";

const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * The blocked-donor list and the two acts that change it. Admin only, every
 * change audited, every block reversible from the same screen.
 */
export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  const denied = requireAdminSession(session);
  if (denied) return denied;

  const index = await readDonorBlocks();

  /* `?userId=` is the donor card's question — "is this one blocked?" — answered
     without sending the whole list to a dialog that only needs one row. */
  const only = request.nextUrl.searchParams.get("userId");
  if (only) {
    return reply({ block: index.rows.find((row) => row.userId === only) ?? null });
  }

  /* The stored row keeps only hashes plus a short hint, so the names come from
     the user table at read time rather than being copied into a second place. */
  const ids = index.rows.map((row) => row.userId).filter((id): id is string => Boolean(id));
  const donors = ids.length
    ? await prisma.user
        .findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true, phone: true } })
        .catch(() => [])
    : [];
  return reply({ rows: index.rows, donors, truncated: index.truncated });
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  const denied = requireAdminSession(session);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as
    | { userId?: unknown; email?: unknown; phone?: unknown; reason?: unknown }
    | null;
  const userId = typeof body?.userId === "string" && /^[a-f0-9]{24}$/i.test(body.userId) ? body.userId : null;
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 3) return reply({ error: "REASON_REQUIRED" }, 400);

  /* Blocking by account also blocks the e-mail and phone ON that account, which
     is the whole point: otherwise the same person gives as a guest and nothing
     stops them. Those are read here rather than taken from the request, so the
     dashboard cannot be used to block an address that is not actually theirs. */
  let email = body?.email;
  let phone = body?.phone;
  if (userId) {
    const donor = await prisma.user
      .findUnique({ where: { id: userId }, select: { email: true, phone: true, role: true } })
      .catch(() => null);
    if (!donor) return reply({ error: "DONOR_NOT_FOUND" }, 404);
    /* An admin or staff account must not be blockable from a donor card: it
       would lock a colleague out of giving and reads as an attack on staff. */
    if (donor.role !== "DONOR") return reply({ error: "NOT_A_DONOR" }, 400);
    email = donor.email;
    phone = donor.phone;
  }
  if (!userId && !email && !phone) return reply({ error: "NOTHING_TO_BLOCK" }, 400);

  const by = session?.user?.email || session?.user?.name || "admin";
  try {
    const row = await blockDonor({ userId, email, phone, reason, blockedBy: by });
    queueAuditLog({
      ...auditActorFromDashboardSession(session!),
      action: "DONOR_BLOCKED",
      entityType: "DonorBlock",
      entityId: row.id,
      messageAr: `حظر متبرع من التبرع — ${reason}`,
      metadata: { blockId: row.id, userId: row.userId, reason },
    });
    return reply(row);
  } catch (failure) {
    const code = (failure as Error).message;
    if (code === "REASON_REQUIRED" || code === "NOTHING_TO_BLOCK") return reply({ error: code }, 400);
    return reply({ error: "DONOR_BLOCK_WRITE_FAILED" }, 503);
  }
}

export async function DELETE(request: NextRequest) {
  const session = await getServerSession(authOptions);
  const denied = requireAdminSession(session);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as { id?: unknown; reason?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id.slice(0, 120) : "";
  if (!/^[uep]:[A-Za-z0-9]+$/.test(id)) return reply({ error: "INVALID_REQUEST" }, 400);
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 300) : "";

  const by = session?.user?.email || session?.user?.name || "admin";
  try {
    await unblockDonor(id);
    queueAuditLog({
      ...auditActorFromDashboardSession(session!),
      action: "DONOR_UNBLOCKED",
      entityType: "DonorBlock",
      entityId: id,
      messageAr: `رفع الحظر عن متبرع${reason ? ` — ${reason}` : ""}`,
      metadata: { blockId: id, reason: reason || null, by },
    });
    return reply({ ok: true });
  } catch {
    return reply({ error: "DONOR_UNBLOCK_FAILED" }, 503);
  }
}
