import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import { prisma } from "@/lib/prisma";
import { auditActorFromDashboardSession, writeAuditLog } from "@/lib/audit-log";
import {
  MAX_COOLDOWN_DAYS,
  MAX_LAPSE_DAYS,
  MIN_COOLDOWN_DAYS,
  MIN_LAPSE_DAYS,
  defaultCooldownDaysFor,
  defaultLapseDaysFor,
  isScheduledEvent,
} from "@/lib/events/catalog";
import { preflightTrigger } from "@/lib/communication/trigger-preflight";

const EVENT_VALUES = [
  "DONATION_PAID",
  "DONATION_FAILED",
  "FIRST_DONATION",
  "USER_REGISTERED",
  "SUBSCRIPTION_CREATED",
  "SUBSCRIPTION_PAYMENT",
  "SUBSCRIPTION_CANCELLED",
  "DONATION_LAPSED",
  "SUBSCRIPTION_RENEWAL_UPCOMING",
] as const;

const createSchema = z.object({
  event: z.enum(EVENT_VALUES),
  channel: z.enum(["EMAIL", "WHATSAPP", "SMS"]),
  templateId: z.string().min(1),
  enabled: z.boolean().optional(),
  // DONATION_LAPSED timing  ignored for event-driven triggers.
  lapseDays: z.number().int().min(MIN_LAPSE_DAYS).max(MAX_LAPSE_DAYS).optional(),
  cooldownDays: z.number().int().min(MIN_COOLDOWN_DAYS).max(MAX_COOLDOWN_DAYS).optional(),
});

async function enrichTriggers(
  rows: { id: string; event: string; channel: string; templateId: string; enabled: boolean; lapseDays: number | null; cooldownDays: number | null; createdAt: Date; updatedAt: Date }[]
) {
  const emailIds = rows.filter((r) => r.channel === "EMAIL").map((r) => r.templateId);
  const waIds = rows.filter((r) => r.channel === "WHATSAPP").map((r) => r.templateId);
  const smsIds = rows.filter((r) => r.channel === "SMS").map((r) => r.templateId);
  const [emails, wa, sms] = await Promise.all([
    emailIds.length
      ? prisma.emailTemplate.findMany({
          where: { id: { in: emailIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    waIds.length
      ? prisma.whatsappTemplate.findMany({
          where: { id: { in: waIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    smsIds.length
      ? prisma.smsTemplate.findMany({
          where: { id: { in: smsIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);
  const nameById = new Map<string, string>();
  for (const t of emails) nameById.set(`E:${t.id}`, t.name);
  for (const t of wa) nameById.set(`W:${t.id}`, t.name);
  for (const t of sms) nameById.set(`S:${t.id}`, t.name);
  return rows.map((r) => ({
    ...r,
    templateName: nameById.get(`${r.channel === "EMAIL" ? "E" : r.channel === "WHATSAPP" ? "W" : "S"}:${r.templateId}`) ?? null,
  }));
}

export async function GET() {
  const session = await getServerSession(authOptions);
  const denied = requireAdminOrDashboardPermission(session, "templates");
  if (denied) return denied;

  const rows = await prisma.messageTrigger.findMany({
    orderBy: [{ event: "asc" }, { createdAt: "desc" }],
  });
  const triggers = await enrichTriggers(rows);
  /* Readiness travels with the row so an enabled-but-unsendable trigger  one whose template lost its
     Meta approval after it was switched on  is visible in the list rather than only in the log. */
  const preflights = await Promise.all(triggers.map((t) => preflightTrigger({ channel: t.channel, templateId: t.templateId, event: t.event }).catch(() => null)));
  return NextResponse.json({ triggers: triggers.map((t, i) => ({ ...t, preflight: preflights[i] })) });
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  const denied = requireAdminOrDashboardPermission(session, "templates");
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid payload", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const { event, channel, templateId, enabled, lapseDays, cooldownDays } = parsed.data;
  const scheduled = isScheduledEvent(event);

  // Validate the templateId actually exists in the matching channel's table.
  const exists =
    channel === "EMAIL"
      ? await prisma.emailTemplate.findUnique({ where: { id: templateId }, select: { id: true } })
      : channel === "WHATSAPP"
        ? await prisma.whatsappTemplate.findUnique({ where: { id: templateId }, select: { id: true } })
        : await prisma.smsTemplate.findUnique({ where: { id: templateId }, select: { id: true } });
  if (!exists) {
    return NextResponse.json({ error: "Template not found for channel" }, { status: 400 });
  }

  /* Enabled means it will fire on the next donation. A trigger that cannot send must not be switched
     on silently  it would skip every recipient and look healthy doing it. Creating it disabled is
     always allowed, so the operator can fix the template and enable it after. */
  if (enabled ?? true) {
    const preflight = await preflightTrigger({ channel, templateId, event });
    if (!preflight.ok) {
      return NextResponse.json({ error: "TRIGGER_NOT_READY", preflight }, { status: 409 });
    }
  }

  const actor = auditActorFromDashboardSession(session!);
  const created = await prisma.messageTrigger.create({
    data: {
      event,
      channel,
      templateId,
      enabled: enabled ?? true,
      lapseDays: scheduled ? lapseDays ?? defaultLapseDaysFor(event) : null,
      cooldownDays: scheduled ? cooldownDays ?? defaultCooldownDaysFor(event) : null,
      createdById: actor.actorId,
    },
  });

  await writeAuditLog({
    ...actor,
    action: "MESSAGE_TRIGGER_CREATE",
    messageAr: `أضاف حدث تلقائي ${event} (${channel})`,
    entityType: "MessageTrigger",
    entityId: created.id,
    stream: "TEAM",
  });
  return NextResponse.json({ trigger: created });
}
