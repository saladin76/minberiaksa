import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { NOT_SOFT_DELETED } from "@/lib/campaign/soft-delete-filter";
import { DEFAULT_RAMADAN_SETTINGS, type RamadanSettings } from "./ramadan-settings";
import { parseRamadanSettings } from "./ramadan-settings-validation";

const KEY = "ramadan";
export class RamadanSettingsConflict extends Error {}
export class RamadanProjectUnavailable extends Error {}

export async function readRamadanSettings() {
  const row = await prisma.recurringPageSettings.findUnique({ where: { id: KEY } });
  return { settings: parseRamadanSettings(row?.configuration), revision: row?.revision ?? null };
}

/** For the public page and the scheduler: defaults (disabled) when there is no database. */
export async function publicRamadanSettings() {
  if (!process.env.DATABASE_URL) return parseRamadanSettings(null);
  return (await readRamadanSettings()).settings;
}

/**
 * 2026-12-11 incident: the root layout started calling `publicRamadanSettings()`
 * uncached, on every single page of the site (not just the Ramadan pages), to
 * decide whether the header shows its "ramadan" link. That put one extra,
 * un-cached database round trip on every page view sitewide  including every
 * step of the donation/checkout journey  which is the kind of added latency
 * that can tip a time-boxed 3D Secure bank redirect into failing. Fixed the
 * same way `listCategories` already caches its own per-page-view read (see
 * lib/minbar/categories.ts): a 5-minute `unstable_cache`, so the header's one
 * boolean no longer costs a live query on every request.
 */
const REVALIDATE_SECONDS = 300;
const cachedRamadanEnabled = unstable_cache(
  async () => (await publicRamadanSettings()).enabled,
  ["minbar-ramadan-enabled"],
  { revalidate: REVALIDATE_SECONDS, tags: ["minbar-ramadan-enabled"] },
);

/** The header's own need: just whether to show the "ramadan" nav link. Cached  never a per-request DB hit. */
export async function ramadanNavEnabled(): Promise<boolean> {
  try {
    return await cachedRamadanEnabled();
  } catch (err) {
    console.error("ramadanNavEnabled failed:", err);
    return false;
  }
}

/** Moves every active Ramadan plan with a card to the new 1 Ramadan (see ramadanRealign). */
export async function realignRamadanPlans(oldStart: string, newStart: string): Promise<{ moved: number; ended: number }> {
  const { ramadanRealign } = await import("@/lib/donations/ramadan-billing");
  const plans = await prisma.subscription.findMany({ where: { frequency: "RAMADAN", status: "ACTIVE", paymentCardId: { not: null } }, select: { id: true, scheduleRule: true, lastBillingDate: true, items: { select: { campaignId: true } } } });
  let moved = 0, ended = 0;
  const now = new Date();
  for (const plan of plans) {
    const next = ramadanRealign(plan.scheduleRule, oldStart, newStart, plan.lastBillingDate, plan.items.map((i) => i.campaignId), now);
    await prisma.$transaction(async (tx) => {
      if (next.done) { await tx.subscription.update({ where: { id: plan.id }, data: { status: "CANCELLED", nextBillingDate: null } }); ended += 1; return; }
      await tx.subscriptionItem.deleteMany({ where: { subscriptionId: plan.id } });
      await tx.subscriptionItem.createMany({ data: next.items.map((i) => ({ subscriptionId: plan.id, campaignId: i.campaignId, amount: i.amount, amountUSD: i.amount })) });
      await tx.subscription.update({ where: { id: plan.id }, data: { nextBillingDate: next.nextBillingDate, amount: next.amount, amountUSD: next.amount, chargeAttempts: 0 } });
      moved += 1;
    });
  }
  return { moved, ended };
}

export async function ramadanProjectOptions() {
  return prisma.campaign.findMany({ where: { AND: [{ isActive: true }, NOT_SOFT_DELETED] }, select: { id: true, title: true }, orderBy: [{ title: "asc" }, { id: "asc" }] });
}

export async function saveRamadanSettings(settings: RamadanSettings, revision: string | null) {
  if (settings.projectIds.length) {
    const available = new Set((await ramadanProjectOptions()).map(project => project.id));
    if (settings.projectIds.some(id => !available.has(id))) throw new RamadanProjectUnavailable();
  }
  // 2026-12-14: `projectsHeroEnabled` is still read by a `.strict()` schema on
  // any build from before this field existed (an older pod mid rolling
  // deploy, or a rollback to one). Writing it unconditionally would make
  // such a build's read of this very document throw RAMADAN_SETTINGS_INVALID
  // the moment anyone saves these settings at all  not only when the admin
  // actually touches this new switch. Omit it from the stored document while
  // it's at its default, so a document stays readable by that older build
  // until the admin deliberately changes it (the same trade the `homeBanner`
  // removal above made, in reverse: there, a field already in old documents
  // had to keep being tolerated; here, a brand new field is kept out of new
  // documents until it is no longer "new" for every build that might read it).
  const { projectsHeroEnabled, ...rest } = settings;
  const toStore = projectsHeroEnabled === DEFAULT_RAMADAN_SETTINGS.projectsHeroEnabled ? rest : settings;
  const nextRevision = randomUUID(), configuration = toStore as unknown as Prisma.InputJsonValue;
  if (revision === null) {
    try { await prisma.recurringPageSettings.create({ data: { id: KEY, configuration, revision: nextRevision } }); }
    catch (error) { if (error && typeof error === "object" && "code" in error && error.code === "P2002") throw new RamadanSettingsConflict(); throw error; }
  } else {
    const changed = await prisma.recurringPageSettings.updateMany({ where: { id: KEY, revision }, data: { configuration, revision: nextRevision } });
    if (changed.count !== 1) throw new RamadanSettingsConflict();
  }
  return { settings, revision: nextRevision };
}
