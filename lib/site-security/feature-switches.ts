import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  defaultSwitches,
  isFeatureKey,
  normalizeSwitches,
  refusedBy,
  REFUSAL_CODE,
  type FeatureKey,
  type FeatureSwitches,
} from "./feature-switches-policy";
import { featureRefusalText } from "./feature-switches-texts";
import { requestLocale } from "./emergency-texts";
import { cardAttackActive } from "./card-attack";

/**
 * Storage and the server-side gate for the per-channel switches.
 *
 * Kept in its own raw collection rather than in GlobalSettings on purpose: this
 * is read on the hot path of every donation, so it needs its own 5-second cache
 * and a hard 1-second read timeout, and it must not be coupled to a settings
 * document that other pages rewrite wholesale.
 *
 * See feature-switches-policy.ts for the two rules this file exists to keep.
 */

export const FEATURE_COLLECTION = "SiteFeatureSwitches";

const CACHE_MS = 5000;
const READ_TIMEOUT_MS = 1000;

let cached: { expires: number; switches: FeatureSwitches } | null = null;

export function clearFeatureSwitchCache() {
  cached = null;
}

/**
 * Cached 5 s like the access rules and the emergency switch. A read problem
 * keeps the last known state; with none, everything is open — a database that
 * is slow or down must not take the donation channels with it.
 */
export async function readFeatureSwitches(): Promise<FeatureSwitches> {
  if (cached && cached.expires > Date.now()) return cached.switches;
  try {
    const result = await Promise.race([
      prisma.$runCommandRaw({
        find: FEATURE_COLLECTION,
        filter: { _id: "site" },
        limit: 1,
        maxTimeMS: READ_TIMEOUT_MS,
      } as Prisma.InputJsonObject),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("FEATURE_SWITCH_READ_TIMEOUT")), READ_TIMEOUT_MS),
      ),
    ]);
    const row = (result as { cursor?: { firstBatch?: Record<string, unknown>[] } }).cursor?.firstBatch?.[0];
    const switches = normalizeSwitches(row);
    cached = { expires: Date.now() + CACHE_MS, switches };
    return switches;
  } catch {
    return cached?.switches ?? defaultSwitches();
  }
}

/** Flip one switch. The reason is kept while closed and cleared on re-opening. */
export async function writeFeatureSwitch(
  key: FeatureKey,
  enabled: boolean,
  changedBy: string,
  reason: string | null,
): Promise<FeatureSwitches> {
  if (!isFeatureKey(key)) throw new Error("UNKNOWN_FEATURE_KEY");
  const state = {
    enabled,
    changedAt: new Date().toISOString(),
    changedBy: changedBy.slice(0, 200),
    reason: enabled ? null : (reason ?? "").trim().slice(0, 300) || null,
  };
  await prisma.$runCommandRaw({
    update: FEATURE_COLLECTION,
    updates: [{ q: { _id: "site" }, u: { $set: { [key]: state } }, upsert: true }],
  } as Prisma.InputJsonObject);
  clearFeatureSwitchCache();
  return readFeatureSwitches();
}

/**
 * The gate. Call from every path that CREATES a donation or a recurring plan,
 * after the payment method and cadence are known and before anything is
 * written. Returns a 503 the checkout can show, or null to carry on.
 *
 * 503 and not 400: the order is well formed, the channel is closed for now.
 */
export async function donationChannelRefusal(
  request: NextRequest | Request,
  order: { paymentMethod: string; recurring: boolean; signedIn: boolean },
): Promise<NextResponse | null> {
  let key: FeatureKey | null = null;
  try {
    key = refusedBy(await readFeatureSwitches(), order);
    /* A card-testing run closes new recurring plans to guests for as long as it
       lasts (card-attack.ts). Same refusal as the switch: the donor sees "not
       available right now", and signing in is still a way through. A one-time
       gift is never refused or delayed here, but it still runs the check, so a
       run made only of one-time 3D gifts reaches the owner's Telegram too. */
    if (!key && !order.signedIn && order.paymentMethod.toUpperCase() === "CARD") {
      const attack = cardAttackActive();
      if (order.recurring && await attack) key = "recurringDonations";
    }
  } catch {
    /* A fault in the gate leaves the channel open, exactly as a failed read
       does. Never refuse a donation because this code threw. */
    return null;
  }
  if (!key) return null;
  const cookieLocale = "cookies" in request
    ? (request as NextRequest).cookies.get("NEXT_LOCALE")?.value
    : undefined;
  const locale = requestLocale(cookieLocale, request.headers.get("referer"));
  return NextResponse.json(
    { error: featureRefusalText(key, locale), code: REFUSAL_CODE[key] },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "600" } },
  );
}
