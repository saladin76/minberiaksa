import "server-only";
import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { paymentRoutingCountry } from "@/lib/donations/payment-routing-country";
import { cardAttackState } from "./card-attack";
import { PASS_MAX_AGE_MS, readCheckoutPass } from "./checkout-pass";
import { TRUST_COOKIE, verifyTrustMark } from "./donation-trust";
import { countLookalikes, riskReasons, type RiskReason } from "./payment-risk-policy";

/** Per-order facts known only when the order is created. Temporary, and no personal data. */
export const CHECKOUT_SIGNALS = "CheckoutSignal", SPENT_PASSES = "CheckoutPassSpent";
const SIGNAL_TTL_MS = 2 * 864e5;
const LOOKUP_TIMEOUT_MS = 3500;
const LOOKALIKE_WINDOW_MS = 10 * 60_000;
const FAMILIAR_WINDOW_MS = 90 * 864e5;
const FAMILIAR_MIN_PAID = 3;

const secret = () => process.env.DONATION_ABUSE_HASH_SECRET || process.env.NEXTAUTH_SECRET || "";
const raw = (cmd: Record<string, unknown>) => prisma.$runCommandRaw(cmd as Prisma.InputJsonObject);

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("RISK_TIMEOUT")), ms); })])
    .finally(() => clearTimeout(timer));
}

/** Spends the pass. The unique `_id` is what makes it single-use across both workers. */
async function spendPass(value: unknown, now: number): Promise<boolean> {
  const id = readCheckoutPass(value, now, secret());
  if (!id) return false;
  const result = await raw({ insert: SPENT_PASSES, documents: [{ _id: id, expiresAt: now + PASS_MAX_AGE_MS }] }) as { n?: number; writeErrors?: unknown[] };
  return result.n === 1 && !result.writeErrors?.length;
}

/**
 * Call after a guest's card order is created and before answering, because the payment
 * request follows at once. Never throws: an order with no record simply pays in 3D.
 */
export async function recordCheckoutSignals(donationId: string | undefined, input: { robotCheckPassed: boolean; checkoutPass: unknown }): Promise<void> {
  if (!donationId) return;
  const now = Date.now();
  try {
    await within((async () => {
      const pass = await spendPass(input.checkoutPass, now).catch(() => false);
      await raw({ update: CHECKOUT_SIGNALS, updates: [{ q: { _id: donationId }, upsert: true, u: { $set: { robot: input.robotCheckPassed, pass, expiresAt: now + SIGNAL_TTL_MS } } }] });
    })(), 1500);
    if (Math.random() < 0.02) for (const name of [CHECKOUT_SIGNALS, SPENT_PASSES])
      void raw({ delete: name, deletes: [{ q: { expiresAt: { $lt: now } }, limit: 0 }] }).catch(() => undefined);
  } catch (error) {
    console.error("[payment-risk] signals not recorded (will use 3D):", error instanceof Error ? error.message : "unknown");
  }
}

type RiskOrder = { id: string; donorId: string; totalAmount: number; currency: string; attribution: unknown };

/** Empty means 2D is fine; otherwise why it is not. A failure is itself a reason. */
export async function paymentRisk(request: NextRequest, order: RiskOrder, userId: string | null): Promise<RiskReason[]> {
  const now = Date.now();
  try {
    return await within((async () => {
      const provenBrowser = verifyTrustMark(request.cookies.get(TRUST_COOKIE)?.value, now, secret());
      const [settled, attack, signals, country, neighbours, decline] = await Promise.all([
        userId ? prisma.donation.findFirst({ where: { donorId: userId, status: "PAID", paidAt: { not: null } }, select: { id: true } }) : null,
        cardAttackState().then((state) => { if (state === null) throw new Error("ATTACK_STATE_UNKNOWN"); return state; }),
        raw({ find: CHECKOUT_SIGNALS, filter: { _id: order.id }, limit: 1, maxTimeMS: 1000 }),
        paymentRoutingCountry(request.headers),
        prisma.donation.findMany({
          where: { paymentMethod: "CARD", totalAmount: order.totalAmount, currency: order.currency, createdAt: { gte: new Date(now - LOOKALIKE_WINDOW_MS) } },
          select: { donorId: true, paidAt: true, attribution: true }, take: 200,
        }),
        prisma.donation.findFirst({
          where: { donorId: order.donorId, status: "FAILED", paymentMethod: "CARD", createdAt: { gte: new Date(now - 864e5) } },
          select: { id: true },
        }),
      ]);
      const familiar = country ? await prisma.donation.findMany({
        where: { donorCountryCode: country, status: "PAID", paidAt: { gte: new Date(now - FAMILIAR_WINDOW_MS) } },
        select: { id: true }, take: FAMILIAR_MIN_PAID,
      }) : [];
      const row = (signals as { cursor?: { firstBatch?: Record<string, unknown>[] } }).cursor?.firstBatch?.[0];
      return riskReasons({
        provenAccount: Boolean(settled), provenBrowser, signedIn: Boolean(userId), attack,
        robotCheckPassed: row?.robot === true, checkoutPass: row?.pass === true,
        familiarCountry: familiar.length >= FAMILIAR_MIN_PAID,
        lookalikes: countLookalikes(order, neighbours), recentDecline: Boolean(decline),
      });
    })(), LOOKUP_TIMEOUT_MS);
  } catch (error) {
    console.error("[payment-risk] check failed (using 3D):", error instanceof Error ? error.message : "unknown");
    return ["check_failed"];
  }
}
