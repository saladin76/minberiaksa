import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ATTACK_HOLD_MS, ATTACK_WINDOW_MS, attackDonorThreshold, cardAttackUntil, type CardFailure } from "./card-attack-policy";

/**
 * Whether a card-testing run is under way. While it is:
 *  - guests cannot start a NEW recurring plan (`donationChannelRefusal`);
 *  - a guest's one-time Albaraka payment goes through 3D Secure even if the
 *    browser asked for 2D (`/api/albaraka/3d/initiate`).
 * Signed-in donors and existing plans are untouched, and it lifts by itself.
 *
 * Fail-open: a slow or failing read means "no attack". A fault here must never
 * be what refuses a donation. See card-attack-policy.ts for the rule.
 */
export const CARD_ATTACK_ALERTS = "CardAttackAlert";
const CACHE_MS = 5000;
const READ_TIMEOUT_MS = 1000;
let cached: { expires: number; until: number | null } | null = null;

/**
 * Cards the bank refused. Some are not FAILED: a 2D refusal that asks for
 * authentication is moved to 3D and stays open, and a bot walks away from that
 * page. Those count too, until they are paid.
 */
async function refusedCards(since: Date): Promise<CardFailure[]> {
  const select = { donorId: true, createdAt: true, billingReason: true, providerTxnType: true } as const;
  const [failed, open] = await Promise.all([
    prisma.donation.findMany({ where: { status: "FAILED", paymentMethod: "CARD", createdAt: { gte: since } }, select, orderBy: { createdAt: "desc" }, take: 1000 }),
    prisma.donation.findMany({ where: { status: "PAID", provider: "ALBARAKA", providerTxnResult: "Processing", createdAt: { gte: since } }, select: { ...select, paidAt: true, providerRaw: true }, orderBy: { createdAt: "desc" }, take: 1000 }),
  ]);
  return [...failed, ...open.filter((row) => !row.paidAt && Boolean((row.providerRaw as { authenticationRecovery?: unknown } | null)?.authenticationRecovery))];
}

export async function cardAttackActive(): Promise<boolean> {
  return (await cardAttackState()) === true;
}

/** The same answer, with `null` for "could not find out", for callers that must not read that as calm. */
export async function cardAttackState(): Promise<boolean | null> {
  const now = Date.now();
  if (cached && cached.expires > now) return cached.until !== null && cached.until > now;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const failures = await Promise.race([
      refusedCards(new Date(now - ATTACK_HOLD_MS - ATTACK_WINDOW_MS)),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("CARD_ATTACK_READ_TIMEOUT")), READ_TIMEOUT_MS); }),
    ]);
    const until = cardAttackUntil(failures, now, attackDonorThreshold(process.env.CARD_ATTACK_DISTINCT_DONORS));
    cached = { expires: now + CACHE_MS, until };
    if (until !== null) void alertOnce(now, until);
    return until !== null;
  } catch (error) {
    console.error("[card-attack] state unknown:", error instanceof Error ? error.message : "unknown");
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One Telegram message per run, not one per attempt. The upsert is the lock:
 * when another worker, or this one, has already announced an alarm that still
 * holds, the filter does not match and the insert collides on `_id`.
 */
async function alertOnce(now: number, until: number): Promise<void> {
  try {
    const result = await prisma.$runCommandRaw({
      update: CARD_ATTACK_ALERTS,
      updates: [{ q: { _id: "site", until: { $lte: now } }, u: { $set: { until, announcedAt: now } }, upsert: true }],
    } as Prisma.InputJsonObject) as { writeErrors?: unknown[] };
    if (result.writeErrors?.length) {
      // Already announced: keep its end in step, so a long run stays one message.
      await prisma.$runCommandRaw({
        update: CARD_ATTACK_ALERTS,
        updates: [{ q: { _id: "site" }, u: { $max: { until } } }],
      } as Prisma.InputJsonObject);
      return;
    }
    console.error("[card-attack] alarm raised");
    const { tgNotify } = await import("@/lib/telegram/client");
    await tgNotify([
      "🚨 <b>موجة تجربة بطاقات على الموقع</b>",
      "بطاقات متبرعين مختلفين اترفضت في نفس الدقائق.",
      "اتقفل التبرع الدوري الجديد للزوار نص ساعة، وتبرع الزائر لمرة واحدة على البركة بقى 3D إجباري.",
      "المسجّلين والتبرعات الدورية القديمة شغالة عادي، والقفل بيتفك لوحده لما الموجة تهدى.",
    ].join("\n"));
  } catch (error) {
    console.error("[card-attack] alert not sent:", error instanceof Error ? error.message : "unknown");
  }
}
