import { formatIstanbulDateKey } from "../admin/istanbul-calendar";
import { monthlyEquivalent } from "./recurring-frequency-filter";
import type { RecurringFrequency } from "../donations/recurring-schedule";

/** One recurring plan created inside the reported window. */
export type NewPlanRow = { id: string; donorId: string | null; createdAt: Date; status: string; amountUSD: number | null; frequency: RecurringFrequency };

export type NewSubscriberMonth = {
  month: string;
  /** Plans created that month, paid or not. */
  created: number;
  /** Of those, the ones whose first payment settled: the real new subscribers. */
  activated: number;
  /** Created but still waiting for the first payment. */
  awaitingFirstPayment: number;
  /** Donors whose first ever activated plan was created that month. */
  newDonors: number;
  /** Activated that month and cancelled since. */
  cancelledSince: number;
  /** Monthly-equivalent USD of the plans activated that month (daily x30.44, Friday x4.35). */
  monthlyUSD: number;
};

/** The `count` Istanbul calendar months ending at `endMonth` (YYYY-MM), oldest first. */
export function monthSequence(endMonth: string, count: number): string[] {
  const [year, month] = endMonth.split("-").map(Number);
  const months: string[] = [];
  for (let back = count - 1; back >= 0; back--) {
    const index = year * 12 + (month - 1) - back;
    months.push(`${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`);
  }
  return months;
}

/**
 * Buckets plans by the Istanbul month they were created in.
 * `activatedIds` are the plans whose first payment settled; `knownDonorIds` are donors who
 * already had an activated plan before the first month, so they are not new.
 */
export function newSubscribersByMonth(
  months: readonly string[],
  rows: readonly NewPlanRow[],
  activatedIds: ReadonlySet<string>,
  knownDonorIds: ReadonlySet<string>,
): NewSubscriberMonth[] {
  const byMonth = new Map<string, NewSubscriberMonth>(months.map((month) => [month, { month, created: 0, activated: 0, awaitingFirstPayment: 0, newDonors: 0, cancelledSince: 0, monthlyUSD: 0 }]));
  const seenDonors = new Set(knownDonorIds);
  const ordered = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const row of ordered) {
    const bucket = byMonth.get(formatIstanbulDateKey(row.createdAt).slice(0, 7));
    if (!bucket) continue;
    bucket.created++;
    if (!activatedIds.has(row.id)) { bucket.awaitingFirstPayment++; continue; }
    bucket.activated++;
    if (row.status === "CANCELLED") bucket.cancelledSince++;
    if (row.amountUSD != null) bucket.monthlyUSD += monthlyEquivalent(row.amountUSD, row.frequency);
    if (row.donorId && !seenDonors.has(row.donorId)) { seenDonors.add(row.donorId); bucket.newDonors++; }
  }
  return months.map((month) => { const bucket = byMonth.get(month)!; return { ...bucket, monthlyUSD: Number(bucket.monthlyUSD.toFixed(2)) }; });
}
