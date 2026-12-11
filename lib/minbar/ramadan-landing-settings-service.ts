import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { RamadanLandingSettings } from "./ramadan-landing-settings";
import { parseRamadanLandingSettings } from "./ramadan-landing-settings-validation";
import { ramadanProjectOptions } from "./ramadan-settings-service";

// Re-exported so existing callers of this service module keep one import for both
// the I/O (read/save) and the pure default-mapping helper; the helper itself now
// lives in the plain, DB-free settings module  see its own doc comment there.
export { defaultDoorMapping } from "./ramadan-landing-settings";

const KEY = "ramadan-landing";
export class RamadanLandingSettingsConflict extends Error {}
export class RamadanLandingProjectUnavailable extends Error {}

export async function readRamadanLandingSettings() {
  const row = await prisma.recurringPageSettings.findUnique({ where: { id: KEY } });
  return { settings: parseRamadanLandingSettings(row?.configuration), revision: row?.revision ?? null };
}

/** For the public page: defaults (disabled) when there is no database. */
export async function publicRamadanLandingSettings() {
  if (!process.env.DATABASE_URL) return parseRamadanLandingSettings(null);
  return (await readRamadanLandingSettings()).settings;
}

/** The same active, non-deleted campaigns the wizard offers  one pool of
 * "real" projects shared by both Ramadan surfaces, so a project published for
 * one is available to the other without a second admin picker elsewhere. */
export { ramadanProjectOptions as ramadanLandingProjectOptions };

export async function saveRamadanLandingSettings(settings: RamadanLandingSettings, revision: string | null) {
  if (settings.projects.length) {
    const available = new Set((await ramadanProjectOptions()).map((project) => project.id));
    if (settings.projects.some((p) => !available.has(p.projectId))) throw new RamadanLandingProjectUnavailable();
  }
  const nextRevision = randomUUID(), configuration = settings as unknown as Prisma.InputJsonValue;
  if (revision === null) {
    try { await prisma.recurringPageSettings.create({ data: { id: KEY, configuration, revision: nextRevision } }); }
    catch (error) { if (error && typeof error === "object" && "code" in error && error.code === "P2002") throw new RamadanLandingSettingsConflict(); throw error; }
  } else {
    const changed = await prisma.recurringPageSettings.updateMany({ where: { id: KEY, revision }, data: { configuration, revision: nextRevision } });
    if (changed.count !== 1) throw new RamadanLandingSettingsConflict();
  }
  return { settings, revision: nextRevision };
}
