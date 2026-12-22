import { z } from "zod";
import { SUPPORTED_CURRENCY_CODES } from "../supported-currencies";
import { DEFAULT_RAMADAN_LANDING_SETTINGS, RAMADAN_LANDING_DOOR_COUNT, type RamadanLandingSettings } from "./ramadan-landing-settings";

const projectId = z.string().regex(/^[a-f0-9]{24}$/i).transform((id) => id.toLowerCase());
const amounts = z.array(z.number().finite().positive()).min(1, "أدخل مبلغًا مقترحًا واحدًا على الأقل")
  .refine((values) => new Set(values).size === values.length, "احذف المبالغ المكررة");

const projectsSchema = z.array(
  /* `group` is optional and trimmed: the links already stored carry no such
     key, and this schema is strict, so a required field would stop the saved
     settings parsing and take the page down on deploy. */
  z.object({ projectId, region: z.enum(["quds", "gaza", "both"]), group: z.string().trim().max(80, "اسم الكارت طويل").optional() }).strict(),
)
  .refine((rows) => new Set(rows.map((r) => r.projectId)).size === rows.length, "المشروع مكرر في القائمة")
  /* One card cannot offer the same region twice: the selector would show two
     identical segments and the second would be unreachable. */
  .refine((rows) => {
    const seen = new Set<string>();
    return rows.every((row) => {
      const group = (row.group ?? "").trim();
      if (!group) return true;
      const key = `${group}\u0000${row.region}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, "لا يمكن تكرار نفس المنطقة داخل كارت واحد");

const doorsSchema = z.array(z.object({ day: z.number().int().min(1).max(RAMADAN_LANDING_DOOR_COUNT), projectId: projectId.nullable() }).strict())
  .length(RAMADAN_LANDING_DOOR_COUNT, `الأبواب يجب أن تكون ${RAMADAN_LANDING_DOOR_COUNT} بابًا بالضبط`)
  .refine((rows) => new Set(rows.map((r) => r.day)).size === rows.length, "رقم اليوم مكرر بين الأبواب")
  .refine((rows) => rows.every((r, i) => r.day === i + 1), "ترتيب الأبواب غير صالح");

export const ramadanLandingSettingsSchema = z.object({
  enabled: z.boolean(),
  projects: projectsSchema,
  doors: doorsSchema,
  quickAmounts: amounts,
  /* Both carry `.default({})`: the settings already stored have neither key,
     and this schema is `.strict()`, so without a default the saved record
     would stop parsing and the page would go down on deploy. */
  quickAmountsByCurrency: z.record(amounts).default({})
    .refine((value) => Object.keys(value).every((code) => SUPPORTED_CURRENCY_CODES.includes(code)), "اختر عملة مدعومة للمبالغ المقترحة"),
  zakatFitrPerPerson: z.number().finite().positive(),
  zakatFitrByCurrency: z.record(z.number().finite().positive()).default({})
    .refine((value) => Object.keys(value).every((code) => SUPPORTED_CURRENCY_CODES.includes(code)), "اختر عملة مدعومة لزكاة الفطر"),
  lastYear: z.object({
    meals: z.number().int().nonnegative(),
    baskets: z.number().int().nonnegative(),
    zakatFamilies: z.number().int().nonnegative(),
    fitrBeneficiaries: z.number().int().nonnegative(),
    verified: z.boolean(),
  }).strict(),
}).strict().superRefine((value, context) => {
  if (value.enabled && !value.projects.length) context.addIssue({ code: z.ZodIssueCode.custom, path: ["projects"], message: "اختر مشروعًا منشورًا واحدًا على الأقل قبل تفعيل الصفحة" });
  const known = new Set(value.projects.map((p) => p.projectId));
  value.doors.forEach((door, i) => {
    if (door.projectId && !known.has(door.projectId)) context.addIssue({ code: z.ZodIssueCode.custom, path: ["doors", i, "projectId"], message: "باب مربوط بمشروع غير موجود في قائمة المشاريع أعلاه" });
  });
});

export function parseRamadanLandingSettings(value: unknown): RamadanLandingSettings {
  if (value == null) return structuredClone(DEFAULT_RAMADAN_LANDING_SETTINGS);
  const parsed = ramadanLandingSettingsSchema.safeParse(value);
  if (!parsed.success) throw new Error("RAMADAN_LANDING_SETTINGS_INVALID");
  return parsed.data;
}
