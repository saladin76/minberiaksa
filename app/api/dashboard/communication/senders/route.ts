import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import { auditActorFromDashboardSession } from "@/lib/audit-log";
import { createSender, listSenders } from "@/lib/communication/sender-service";
import { publicSender } from "@/lib/communication/public-sender";
import { listRoutingRules } from "@/lib/communication/routing-rule-service";
import { COMMUNICATION_CHANNELS, ACTIVE_COMMUNICATION_PROVIDERS, COMMUNICATION_PURPOSES, isActiveSenderProvider } from "@/lib/communication/communication-runtime-types";
import { getActiveCommunicationRuntimeBundle } from "@/lib/communication/runtime-config";

/**
 * Senders and routing rules, for the operator.
 *
 * `sender-service` and `routing-rule-service` have existed all along, with no endpoint and no screen:
 * the platform could route between several business numbers, but nobody could create one, so in
 * practice every message went out from the single environment default. This is the missing half.
 *
 * Provider credentials are never returned. Sender identifiers such as WABA ID and Phone Number ID
 * are not credentials; they are returned only from this permission-protected dashboard endpoint so
 * an operator can edit an existing sender without retyping identifiers.
 */

const senderSchema = z.object({
  channel: z.enum(COMMUNICATION_CHANNELS),
  provider: z.enum(ACTIVE_COMMUNICATION_PROVIDERS),
  name: z.string().min(1).max(120),
  displayName: z.string().max(120).nullable().optional(),
  phoneNumberId: z.string().regex(/^\d+$/).max(64).nullable().optional(),
  displayPhoneNumber: z.string().max(32).nullable().optional(),
  businessAccountId: z.string().regex(/^\d+$/).max(64).nullable().optional(),
  senderEmail: z.string().email().max(200).nullable().optional(),
  smsSender: z.string().max(32).nullable().optional(),
  supportedLocales: z.array(z.string().min(2).max(8)).max(32).optional(),
  supportedCountries: z.array(z.string().length(2)).max(64).optional(),
  supportedPurposes: z.array(z.enum(COMMUNICATION_PURPOSES)).max(4).optional(),
  status: z.enum(["ACTIVE", "DISABLED", "NEEDS_ATTENTION", "NOT_CONFIGURED"]).optional(),
  isDefault: z.boolean().optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(999).optional(),
}).superRefine((value, ctx) => {
  if (!isActiveSenderProvider(value.channel, value.provider)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["provider"], message: "اختر مزوّدًا نشطًا يدعم قناة الإرسال." });
  if (value.channel === "WHATSAPP") {
    if (value.provider !== "META_WHATSAPP") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["provider"], message: "WhatsApp sender must use META_WHATSAPP." });
    }
    if (!value.phoneNumberId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["phoneNumberId"], message: "Phone Number ID is required for WhatsApp." });
    }
    if (!value.businessAccountId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["businessAccountId"], message: "WABA ID is required for WhatsApp." });
    }
    if (!value.displayPhoneNumber) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["displayPhoneNumber"], message: "Display phone number is required for WhatsApp." });
    }
  }
});

export async function GET() {
  const session = await getServerSession(authOptions);
  // Read-only inventory of senders/routing rules: the same tier the dashboard
  // page itself requires to even show this screen ("platformConnections"),
  // not "messages"  support/inbox staff should not be able to enumerate
  // which business numbers/addresses exist just by calling this directly.
  const denied = requireAdminOrDashboardPermission(session, "platformConnections");
  if (denied) return denied;

  const [senders, rules, runtime] = await Promise.all([
    listSenders(),
    listRoutingRules(),
    getActiveCommunicationRuntimeBundle(),
  ]);

  /* The environment defaults are shown because they are what serves a channel with no sender rows 
     the one case the resolver still falls back to them. Presence only, never the values. */
  const environmentDefaults = {
    WHATSAPP: runtime.meta.configured && Boolean(runtime.meta.values.defaultPhoneNumberId),
    EMAIL: runtime.elasticEmail.configured && Boolean(runtime.elasticEmail.values.senderEmail),
    SMS: runtime.netgsm.configured || runtime.brevoSms.configured,
  };

  return NextResponse.json({
    ok: true,
    senders: senders.map(publicSender),
    rules: rules.map((rule) => ({
      id: rule.id,
      channel: rule.channel,
      locale: rule.locale,
      country: rule.country,
      purpose: rule.purpose,
      senderId: rule.senderId,
      fallbackSenderId: rule.fallbackSenderId,
      priority: rule.priority,
      enabled: rule.enabled,
      notes: rule.notes,
    })),
    environmentDefaults,
  });
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  // Creating a sender repoints which number/address donors see  gated the
  // same way the dashboard UI already gates this screen's "manage" actions
  // (see SenderRoutingManager.tsx), not the much more common "messages"
  // (inbox) permission.
  const denied = requireAdminOrDashboardPermission(session, "platformConnectionsManage");
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = senderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid payload", issues: parsed.error.flatten() }, { status: 400 });
  }

  const result = await createSender(parsed.data, auditActorFromDashboardSession(session!));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, sender: publicSender(result.data) });
}
