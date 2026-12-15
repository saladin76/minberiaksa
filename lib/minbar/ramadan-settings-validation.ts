import { z } from "zod";
import { SUPPORTED_CURRENCY_CODES } from "../supported-currencies";
import { DEFAULT_RAMADAN_SETTINGS, type RamadanSettings } from "./ramadan-settings";

const amounts = z.array(z.number().finite().positive()).min(1, "أدخل مبلغًا مقترحًا واحدًا على الأقل").refine(values => new Set(values).size === values.length, "احذف المبالغ المكررة");
const isRealDate = (value: string) => { const d = new Date(value + "T00:00:00Z"); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value; };
const ramadanSettingsShape = {
  enabled: z.boolean(),
  hijriYear: z.number().int().min(1440, "سنة هجرية غير صالحة").max(1500, "سنة هجرية غير صالحة"),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "أدخل تاريخ 1 رمضان").refine(isRealDate, "أدخل تاريخ 1 رمضان"),
  startConfirmed: z.boolean(),
  amounts,
  byCurrency: z.record(amounts).refine(value => Object.keys(value).every(code => SUPPORTED_CURRENCY_CODES.includes(code)), "اختر عملة مدعومة للمبالغ المقترحة"),
  projectIds: z.array(z.string().regex(/^[a-f0-9]{24}$/i).transform(id => id.toLowerCase())).refine(ids => new Set(ids).size === ids.length, "المشروع مكرر في القائمة"),
  doubleLast10: z.boolean(),
  homeSection: z.boolean().default(false),
  campaignsBanner: z.boolean().default(false),
  projectsHeroEnabled: z.boolean().default(true),
};
const superRefineRequiresProject = (value: { enabled: boolean; projectIds: string[] }, context: z.RefinementCtx) => {
  if (value.enabled && !value.projectIds.length) context.addIssue({ code: z.ZodIssueCode.custom, path: ["projectIds"], message: "اختر مشروعًا منشورًا واحدًا على الأقل قبل تفعيل الخدمة" });
};
// Used to validate the admin PUT body: an unrecognized key there is almost
// certainly a client bug, so it's rejected outright.
export const ramadanSettingsSchema = z.object(ramadanSettingsShape).strict().superRefine(superRefineRequiresProject);
// Used to parse a stored document. Deliberately NOT `.strict()`: a key this
// build doesn't know about yet (added by a newer build, during a rolling
// deploy, or left over after a rollback to an older build) is silently
// dropped instead of making the whole document unreadable  the reverse of
// `.strict()`'s admin-input role above. Add new fields here with `.default()`
// so older stored documents (missing the key) still parse.
const storedRamadanSettingsSchema = z.object(ramadanSettingsShape).superRefine(superRefineRequiresProject);

export function parseRamadanSettings(value: unknown): RamadanSettings {
  if (value == null) return structuredClone(DEFAULT_RAMADAN_SETTINGS);
  // `homeBanner` was a stored field (the homepage's own Ramadan-banner toggle),
  // removed 2026-12-12, before unknown stored keys were tolerated below. Kept
  // so a row saved before that fix (if any ever reached the database) still
  // loads; the key itself is never read or written again.
  const asObject = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const rest = { ...asObject };
  delete rest.homeBanner;
  const parsed = storedRamadanSettingsSchema.safeParse(rest);
  if (!parsed.success) throw new Error("RAMADAN_SETTINGS_INVALID");
  return parsed.data;
}
