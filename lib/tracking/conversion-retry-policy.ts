/** When the sweep in `resume-missing-conversions.ts` may try a donation again. Pure, so it is tested directly. */
const RETRY_EVERY_MS = 30 * 60_000;
const MAX_ATTEMPTS = 8;

/* The ledger is written through Prisma's raw command, which stores `updatedAt` as ISO text on new
   rows; older rows hold a date. Both are read. */
const asMs = (value: unknown): number => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") return Date.parse(value) || 0;
  if (value && typeof value === "object" && "$date" in value) return asMs((value as { $date: unknown }).$date);
  return 0;
};

/** May this donation be tried now, given its Meta server rows in the ledger? */
export function conversionRetryDue(rows: Array<{ updatedAt?: unknown; attempts?: unknown }>, nowMs: number): "due" | "wait" | "gave-up" {
  if (rows.some((row) => Number(row.attempts ?? 0) >= MAX_ATTEMPTS)) return "gave-up";
  if (rows.some((row) => nowMs - asMs(row.updatedAt) < RETRY_EVERY_MS)) return "wait";
  return "due";
}
