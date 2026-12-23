import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminSession } from "@/lib/dashboard/api-auth";
import { prisma } from "@/lib/prisma";
import { clearGuardSettingsCache, ENFORCEMENT_AVAILABLE, GUARD_ATTEMPTS, GUARD_CASES, GUARD_EVENTS, GUARD_SETTINGS, readGuardSettings } from "@/lib/site-security/donation-guard";
import { turnstileRefusalSummary } from "@/lib/site-security/turnstile-refusals";
import { auditActorFromSiteSession, writeAuditLog } from "@/lib/audit-log";

export const dynamic = "force-dynamic";
const rows = (r: unknown) => ((r as { cursor?: { firstBatch?: Record<string, unknown>[] } })?.cursor?.firstBatch ?? []);
const raw = (cmd: Record<string, unknown>) => prisma.$runCommandRaw(cmd as Prisma.InputJsonObject);

/** Admin-only, read-only overview of the donation guard (hashed keys only, no personal data). */
export async function GET() {
  const denied = requireAdminSession(await getServerSession(authOptions));
  if (denied) return denied;
  try {
    const now = Date.now(), week = now - 7 * 864e5;
    /* Turnstile sits in front of this guard and answers the same question the
       console is for, so its refusals are read beside the guard's own. */
    const [settings, events, recent, cases, openList, attempts, turnstile] = await Promise.all([
      readGuardSettings({ fresh: true }),
      raw({ aggregate: GUARD_EVENTS, pipeline: [{ $match: { at: { $gte: week } } }, { $group: { _id: { t: "$transition", k: "$keyType", known: "$known" }, n: { $sum: 1 } } }], cursor: {}, maxTimeMS: 3000 }),
      raw({ find: GUARD_EVENTS, filter: {}, sort: { at: -1 }, limit: 50, projection: { _id: 0, expiresAt: 0 }, maxTimeMS: 3000 }),
      raw({ aggregate: GUARD_CASES, pipeline: [{ $group: { _id: "$phase", n: { $sum: 1 } } }], cursor: {}, maxTimeMS: 3000 }),
      /* The cases a person can act on. Hashed keys only — there is nothing here to
         identify a donor by, which is the point: releasing is a decision about an
         abuse case, not about a named person. */
      raw({ find: GUARD_CASES, filter: { phase: { $in: ["BLOCKED", "COOLDOWN"] } }, sort: { updatedAt: -1 }, limit: 100, maxTimeMS: 3000 }),
      raw({ count: GUARD_ATTEMPTS, query: { at: { $gte: now - 864e5 } }, maxTimeMS: 3000 }),
      turnstileRefusalSummary(7),
    ]);
    return NextResponse.json({
      settings, enforcementAvailable: ENFORCEMENT_AVAILABLE,
      last7Days: rows(events).map((r) => ({ ...(r._id as object), count: r.n })),
      recentEvents: rows(recent).map((e) => ({ ...e, at: new Date(Number(e.at)).toISOString() })),
      openCases: Object.fromEntries(rows(cases).map((r) => [String(r._id), r.n])),
      cases: rows(openList).map((c) => ({
        key: String(c._id).slice(0, 12),
        keyType: c.keyType ?? null,
        phase: c.phase ?? null,
        known: Boolean(c.known),
        monitorOnly: Boolean(c.monitor),
        lastUnpaid: typeof c.lastUnpaid === "number" ? c.lastUnpaid : null,
        updatedAt: c.updatedAt ? new Date(Number(c.updatedAt)).toISOString() : null,
        cooldownUntil: c.cooldownUntil ? new Date(Number(c.cooldownUntil)).toISOString() : null,
      })),
      cardAttemptsLast24h: (attempts as { n?: number }).n ?? 0,
      turnstile,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[donation-guard] overview failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "GUARD_OVERVIEW_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}

/**
 * Release one case, or change the guard's mode.
 *
 * Releasing clears the case and leaves a `releasedAt` marker. The marker is the part
 * that matters: the attempts that caused the freeze are still inside the counting
 * window, so without a point to count from, the donor's very next try would re-freeze
 * them on the spot and the release would mean nothing.
 *
 * The attempt rows themselves are kept — a key that goes straight back to failing is
 * caught again within minutes, so this forgives rather than whitelists — and they
 * have to be kept, because one row carries every key hash from that attempt at once.
 * Deleting it to forgive one of them would silently forgive the other three behind
 * it, which is exactly wrong when an abuser shares a network with a real donor.
 *
 * Every release is audited. A frozen donor who called in is the ordinary case, and
 * the next person to look should be able to see who let them through and when.
 */
export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  const denied = requireAdminSession(session);
  // `requireAdminSession` already refuses a missing session; the second check is
  // what tells the compiler so, and keeps this honest if that ever changes.
  if (denied || !session) return denied ?? NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { action?: unknown; key?: unknown; mode?: unknown } | null;
  const action = typeof body?.action === "string" ? body.action : "";

  try {
    if (action === "release") {
      // The UI only ever has the shortened key, so match on its prefix.
      const key = typeof body?.key === "string" && /^[a-f\d]{6,40}$/i.test(body.key) ? body.key : null;
      if (!key) return NextResponse.json({ error: "INVALID_KEY" }, { status: 400 });
      const found = rows(await raw({ find: GUARD_CASES, filter: { _id: { $regex: `^${key}` } }, limit: 2, maxTimeMS: 3000 }));
      if (found.length !== 1) {
        return NextResponse.json({ error: found.length ? "KEY_AMBIGUOUS" : "KEY_NOT_FOUND" }, { status: found.length ? 409 : 404 });
      }
      const id = String(found[0]._id);
      await raw({ update: GUARD_CASES, updates: [{ q: { _id: id }, u: {
        $set: { releasedAt: Date.now(), releasedBy: session.user?.id ?? null },
        // No phase means no case: evaluateKey reads this row as a clean slate.
        $unset: { phase: "", cooldownUntil: "", probationSince: "", blockedAt: "" },
      } }] });
      await writeAuditLog({
        ...auditActorFromSiteSession(session),
        action: "DONATION_GUARD_RELEASED",
        messageAr: `تم فك تجميد حالة في حارس التبرعات (${found[0].keyType ?? "?"} · ${id.slice(0, 12)})`,
        messageEn: `Released a donation guard case (${found[0].keyType ?? "?"} · ${id.slice(0, 12)})`,
        entityType: "DonationGuardCase",
        entityId: id.slice(0, 12),
        metadata: { keyType: found[0].keyType ?? null, phase: found[0].phase ?? null },
        stream: "TEAM",
      }).catch(() => {});
      return NextResponse.json({ ok: true, released: id.slice(0, 12) });
    }

    if (action === "mode") {
      const mode = body?.mode;
      if (mode !== "OFF" && mode !== "MONITOR" && mode !== "ENFORCE") {
        return NextResponse.json({ error: "INVALID_MODE" }, { status: 400 });
      }
      const current = await readGuardSettings({ fresh: true });
      await raw({ update: GUARD_SETTINGS, updates: [{ q: { _id: "default" }, upsert: true, u: { $set: { ...current, mode, updatedAt: Date.now() } } }] });
      /* The read above refilled this worker's cache with the mode being
         replaced, and the donation path reads from that cache. Clearing it
         means this worker starts enforcing the new mode at once instead of in
         five seconds; the other worker catches up on its own. The dashboard
         reads fresh either way. */
      clearGuardSettingsCache();
      await writeAuditLog({
        ...auditActorFromSiteSession(session),
        action: "DONATION_GUARD_MODE_CHANGED",
        messageAr: `تم تغيير وضع حارس التبرعات من ${current.mode} إلى ${mode}`,
        messageEn: `Donation guard mode changed from ${current.mode} to ${mode}`,
        entityType: "DonationGuardSettings",
        metadata: { from: current.mode, to: mode },
        stream: "TEAM",
      }).catch(() => {});
      return NextResponse.json({ ok: true, mode });
    }

    return NextResponse.json({ error: "UNKNOWN_ACTION" }, { status: 400 });
  } catch (error) {
    console.error("[donation-guard] action failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "GUARD_ACTION_FAILED" }, { status: 503 });
  }
}
