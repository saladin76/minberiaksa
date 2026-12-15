import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { prisma } from "@/lib/prisma";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import { parseMinDonation } from "@/lib/minbar/donation-amount";
import {
  parseSuggestedTeamSupport,
  validateSuggestedTeamSupportBody,
} from "@/lib/campaign/suggested-team-support";
import { Prisma } from "@prisma/client";
import { isMainGateway, parseMainGateway } from "@/lib/payment-gateway";
import type { AlbarakaCheckoutMode } from "@/lib/donations/albaraka-checkout-mode";

function parseAlbarakaDefaultMode(value: unknown): AlbarakaCheckoutMode {
  return value === "2D" ? "2D" : "3D";
}
import { albaraka2DConfig, isAlbarakaConfigured, isAlbarakaRecurringCheckoutReady } from "@/lib/albaraka";
import { auditActorFromDashboardSession, writeAuditLog } from "@/lib/audit-log";
import { parseCartUpsell, validateCartUpsellBody } from "@/lib/minbar/cart-upsell";

/** Fetch the single GlobalSettings record, creating an empty one on first read. */
async function getOrCreateSettings() {
  const existing = await prisma.globalSettings.findFirst({
    orderBy: { createdAt: "asc" },
  });
  if (existing) return existing;
  return prisma.globalSettings.create({ data: {} });
}

/** Public GET  exposes only the donation-flow defaults clients need. */
export async function GET() {
  try {
    const settings = await prisma.globalSettings.findFirst({
      orderBy: { createdAt: "asc" },
      select: { suggestedTeamSupport: true, teamSupportEnabled: true, cartUpsell: true, payforEnabled: true, payforSaudiRoutingEnabled: true, mainGateway: true, allowAnyAmount: true, minDonation: true, albarakaDefaultVerificationMode: true },
    });
    const albaraka = albaraka2DConfig();
    return NextResponse.json({
      suggestedTeamSupport: parseSuggestedTeamSupport(settings?.suggestedTeamSupport),
      // The basket's "support the team" step; default on before any record exists.
      teamSupportEnabled: settings?.teamSupportEnabled ?? true,
      // The basket's cross-sell campaigns; empty means the built-in suggestions.
      cartUpsell: parseCartUpsell(settings?.cartUpsell),
      // Default true  first read before any record exists must still let
      // PayFor remain available for TRY donors.
      payforEnabled: settings?.payforEnabled ?? true,
      payforSaudiRoutingEnabled: settings?.payforSaudiRoutingEnabled === true,
      mainGateway: parseMainGateway(settings?.mainGateway),
      // Off: every donation line is at least $1. On: any amount, as given.
      allowAnyAmount: settings?.allowAnyAmount === true,
      minDonation: parseMinDonation(settings?.minDonation),
      // Neither flag is a secret; the checkout dialogs need them to decide whether
      // to render our own card form (Albaraka signs the card fields into the MAC,
      // so with the bank's hosted page turned on we must not collect them).
      // Both selectable modes retain our card form. 3D adds bank verification
      // after submission; the bank-hosted card-entry (OOS) page is not used.
      albarakaUseOOS: false,
      // One-time Albaraka checkout only; recurring plans always stay "2D"
      // regardless of this setting (see lib/donations/albaraka-checkout-mode.ts).
      albarakaDefaultVerificationMode: parseAlbarakaDefaultMode(settings?.albarakaDefaultVerificationMode),
      albarakaConfigured: isAlbarakaConfigured(albaraka),
      albarakaRecurringReady: isAlbarakaRecurringCheckoutReady(),
    });
  } catch (e) {
    console.error("Error fetching global settings:", e);
    return NextResponse.json(
      { error: "Failed to fetch global settings" },
      { status: 500 }
    );
  }
}

/**
 * PUT  partial update. Each field has its own permission requirement:
 *   - suggestedTeamSupport → `campaigns` perm
 *   - payforEnabled       → `generalSettings` perm
 *   - mainGateway         → `generalSettings` perm
 *   - allowAnyAmount      → `generalSettings` perm
 * A single request mixing them must satisfy every matching check.
 */
export async function PUT(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);

    const body = (await request.json().catch(() => null)) as
      | Record<string, unknown>
      | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    if (body.teamSupportEnabled !== undefined) {
      const denied = requireAdminOrDashboardPermission(session, "campaigns");
      if (denied) return denied;
      if (typeof body.teamSupportEnabled !== "boolean") {
        return NextResponse.json({ error: "teamSupportEnabled must be a boolean" }, { status: 400 });
      }
    }
    if (body.suggestedTeamSupport !== undefined || body.cartUpsell !== undefined) {
      const denied = requireAdminOrDashboardPermission(session, "campaigns");
      if (denied) return denied;
    }
    if (body.payforEnabled !== undefined || body.payforSaudiRoutingEnabled !== undefined || body.mainGateway !== undefined || body.allowAnyAmount !== undefined || body.minDonation !== undefined || body.albarakaDefaultVerificationMode !== undefined) {
      const denied = requireAdminOrDashboardPermission(session, "generalSettings");
      if (denied) return denied;
    }

    const updateData: Prisma.GlobalSettingsUpdateInput = {};
    if (typeof body.teamSupportEnabled === "boolean") {
      updateData.teamSupportEnabled = body.teamSupportEnabled;
    }

    if (body.suggestedTeamSupport !== undefined) {
      try {
        if (body.suggestedTeamSupport === null) {
          /* MongoDB: an optional Json column is cleared with a plain null. */
          updateData.suggestedTeamSupport = null;
        } else {
          const v = validateSuggestedTeamSupportBody(body.suggestedTeamSupport);
          if (v) {
            updateData.suggestedTeamSupport = v as unknown as Prisma.InputJsonValue;
          }
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Invalid suggestedTeamSupport";
        return NextResponse.json({ error: msg }, { status: 400 });
      }
    }

    if (body.cartUpsell !== undefined) {
      try {
        updateData.cartUpsell =
          body.cartUpsell === null ? null : (validateCartUpsellBody(body.cartUpsell) as unknown as Prisma.InputJsonValue);
      } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : "Invalid cartUpsell" }, { status: 400 });
      }
    }

    if (body.payforEnabled !== undefined) {
      if (typeof body.payforEnabled !== "boolean") {
        return NextResponse.json(
          { error: "payforEnabled must be a boolean" },
          { status: 400 }
        );
      }
      updateData.payforEnabled = body.payforEnabled;
    }

    if (body.payforSaudiRoutingEnabled !== undefined) {
      if (typeof body.payforSaudiRoutingEnabled !== "boolean") return NextResponse.json({ error: "payforSaudiRoutingEnabled must be a boolean" }, { status: 400 });
      updateData.payforSaudiRoutingEnabled = body.payforSaudiRoutingEnabled;
    }

    if (body.allowAnyAmount !== undefined) {
      if (typeof body.allowAnyAmount !== "boolean") {
        return NextResponse.json({ error: "allowAnyAmount must be a boolean" }, { status: 400 });
      }
      updateData.allowAnyAmount = body.allowAnyAmount;
    }

    if (body.minDonation !== undefined) {
      const raw = body.minDonation as { usd?: unknown; byCurrency?: unknown } | null;
      const parsed = parseMinDonation(raw);
      const sentCodes = raw && typeof raw.byCurrency === "object" && raw.byCurrency ? Object.keys(raw.byCurrency as object) : [];
      if (!raw || typeof raw.usd !== "number" || parsed.usd !== Math.round(raw.usd * 100) / 100 || sentCodes.length !== Object.keys(parsed.byCurrency).length) {
        return NextResponse.json({ error: "minDonation must be { usd > 0, byCurrency: { CODE: amount > 0 } }" }, { status: 400 });
      }
      updateData.minDonation = JSON.parse(JSON.stringify(parsed)); // plain JSON for the Json column
    }

    if (body.mainGateway !== undefined) {
      if (!isMainGateway(body.mainGateway)) {
        return NextResponse.json(
          { error: 'mainGateway must be "STRIPE", "ALBARAKA" or "PAYFOR"' },
          { status: 400 }
        );
      }
      // Refuse to nominate a gateway that can't actually take a payment  without
      // the encryption key every MAC we build would be rejected by the bank, and
      // donors would hit a dead checkout.
      if (body.mainGateway === "ALBARAKA" && !isAlbarakaConfigured()) {
        return NextResponse.json(
          {
            error:
              "Albaraka is not configured on the server (ALBARAKA_ENC_KEY is missing).",
          },
          { status: 400 }
        );
      }
      // PayFor as main needs PayFor switched on (this request or already saved).
      if (body.mainGateway === "PAYFOR" && (body.payforEnabled === false || (body.payforEnabled === undefined && (await prisma.globalSettings.findFirst({ orderBy: { createdAt: "asc" }, select: { payforEnabled: true } }))?.payforEnabled === false))) {
        return NextResponse.json({ error: "Turn PayFor on before making it the main gateway." }, { status: 400 });
      }
      updateData.mainGateway = body.mainGateway;
    }

    if (body.albarakaDefaultVerificationMode !== undefined) {
      if (body.albarakaDefaultVerificationMode !== "2D" && body.albarakaDefaultVerificationMode !== "3D") {
        return NextResponse.json(
          { error: 'albarakaDefaultVerificationMode must be "2D" or "3D"' },
          { status: 400 }
        );
      }
      updateData.albarakaDefaultVerificationMode = body.albarakaDefaultVerificationMode;
    }

    const existing = await getOrCreateSettings();
    const saved = await prisma.globalSettings.update({
      where: { id: existing.id },
      data: updateData,
      select: { suggestedTeamSupport: true, teamSupportEnabled: true, cartUpsell: true, payforEnabled: true, payforSaudiRoutingEnabled: true, mainGateway: true, allowAnyAmount: true, minDonation: true, albarakaDefaultVerificationMode: true },
    });

    // Gateway settings decide where every new donation's money goes, so each
    // change is recorded with who, when, what it was, what it became and why.
    const beforeGateway = parseMainGateway(existing.mainGateway);
    const afterGateway = parseMainGateway(saved.mainGateway);
    const beforePayfor = existing.payforEnabled ?? true;
    const afterPayfor = saved.payforEnabled ?? true;
    const beforeAnyAmount = existing.allowAnyAmount === true;
    const afterAnyAmount = saved.allowAnyAmount === true;
    const beforeMin = JSON.stringify(parseMinDonation(existing.minDonation)), afterMin = JSON.stringify(parseMinDonation(saved.minDonation));
    const beforeAlbarakaMode = parseAlbarakaDefaultMode(existing.albarakaDefaultVerificationMode);
    const afterAlbarakaMode = parseAlbarakaDefaultMode(saved.albarakaDefaultVerificationMode);
    if (session && (beforeGateway !== afterGateway || beforePayfor !== afterPayfor || beforeAnyAmount !== afterAnyAmount || beforeMin !== afterMin || existing.payforSaudiRoutingEnabled !== saved.payforSaudiRoutingEnabled || beforeAlbarakaMode !== afterAlbarakaMode)) {
      const actor = auditActorFromDashboardSession(session);
      const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) || null : null;
      const parts: string[] = [];
      if (existing.payforSaudiRoutingEnabled !== saved.payforSaudiRoutingEnabled) parts.push(`توجيه السعودية إلى PayFor: ${saved.payforSaudiRoutingEnabled === true}`);
      if (beforeGateway !== afterGateway) parts.push(`البوابة الرئيسية من ${beforeGateway} إلى ${afterGateway}`);
      if (beforePayfor !== afterPayfor) parts.push(`PayFor ${afterPayfor ? "مفعّل" : "معطّل"} (كان ${beforePayfor ? "مفعّلًا" : "معطّلًا"})`);
      if (beforeMin !== afterMin) { const m = parseMinDonation(saved.minDonation); parts.push(`الحد الأدنى للتبرع: ${m.usd} USD${Object.keys(m.byCurrency).length ? " · " + Object.entries(m.byCurrency).map(([c, a]) => `${a} ${c}`).join("، ") : ""}`); }
      if (beforeAnyAmount !== afterAnyAmount) parts.push(`مبلغ التبرع: ${afterAnyAmount ? "أي مبلغ بعملة المتبرع" : "الحد الأدنى حسب الإعداد"}`);
      if (beforeAlbarakaMode !== afterAlbarakaMode) parts.push(`افتراضي التحقق في بنك البركة (دفعة واحدة) من ${beforeAlbarakaMode} إلى ${afterAlbarakaMode}`);
      await writeAuditLog({
        ...actor,
        stream: "TEAM",
        action: "PAYMENT_GATEWAY_UPDATE",
        messageAr: `${actor.actorName ?? "مسؤول"} غيّر إعدادات الدفع: ${parts.join("، ")}${reason ? `  السبب: ${reason}` : ""}`,
        messageEn: `${actor.actorName ?? "Admin"} changed payment settings: gateway ${beforeGateway} → ${afterGateway}, PayFor ${beforePayfor} → ${afterPayfor}, allow any amount ${beforeAnyAmount} → ${afterAnyAmount}, Albaraka one-time default ${beforeAlbarakaMode} → ${afterAlbarakaMode}`,
        entityType: "GlobalSettings",
        entityId: existing.id,
        metadata: {
          oldSaudiRouting: existing.payforSaudiRoutingEnabled === true,
          newSaudiRouting: saved.payforSaudiRoutingEnabled === true,
          oldGateway: beforeGateway,
          newGateway: afterGateway,
          oldPayforEnabled: beforePayfor,
          newPayforEnabled: afterPayfor,
          oldAllowAnyAmount: beforeAnyAmount,
          newAllowAnyAmount: afterAnyAmount,
          oldAlbarakaDefaultVerificationMode: beforeAlbarakaMode,
          newAlbarakaDefaultVerificationMode: afterAlbarakaMode,
          reason,
        },
      });
    }

    return NextResponse.json({
      suggestedTeamSupport: parseSuggestedTeamSupport(saved.suggestedTeamSupport),
      teamSupportEnabled: saved.teamSupportEnabled,
      cartUpsell: parseCartUpsell(saved.cartUpsell),
      payforEnabled: saved.payforEnabled,
      payforSaudiRoutingEnabled: saved.payforSaudiRoutingEnabled === true,
      mainGateway: parseMainGateway(saved.mainGateway),
      allowAnyAmount: saved.allowAnyAmount === true,
      minDonation: parseMinDonation(saved.minDonation),
      albarakaDefaultVerificationMode: afterAlbarakaMode,
    });
  } catch (e) {
    console.error("Error updating global settings:", e);
    return NextResponse.json(
      { error: "Failed to update global settings" },
      { status: 500 }
    );
  }
}
