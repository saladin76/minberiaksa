/**
 * What the Albaraka scheduler does with a RAMADAN plan after a paid day (phase 2b). Pure: the
 * scheduler passes the plan and the dashboard's 1 Ramadan, and applies the result inside its
 * own settle transaction. The next day's amount becomes the plan amount, split over the plan's
 * projects, so the existing charge path bills it unchanged; after the last day the plan closes.
 */
import { nextRamadanCharge, parseRamadanRule, ramadanChargeAt, ramadanDate, splitAmount } from "./ramadan-schedule";
import { DEFAULT_RAMADAN_SETTINGS } from "../minbar/ramadan-settings";

/** 1 Ramadan from the stored settings document; the default when it is missing or malformed. */
export function ramadanStartDateFrom(configuration: unknown): string {
  const value = (configuration as { startDate?: unknown } | null | undefined)?.startDate;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value) return value;
  return DEFAULT_RAMADAN_SETTINGS.startDate;
}

export type RamadanAdvance =
  | { done: false; nextBillingDate: Date; amount: number; items: { campaignId: string; amount: number }[] }
  | { done: true; nextBillingDate: null };

export function ramadanAdvance(scheduleRule: unknown, startDate: string, fallbackProjectIds: string[], now: Date): RamadanAdvance {
  const rule = parseRamadanRule(scheduleRule);
  if (!rule) return { done: true, nextBillingDate: null };
  const next = nextRamadanCharge(rule, startDate, now);
  if (!next) return { done: true, nextBillingDate: null };
  const stored = (scheduleRule as { projectIds?: unknown }).projectIds;
  const projectIds = Array.isArray(stored) && stored.every((id) => typeof id === "string") && stored.length ? (stored as string[]) : fallbackProjectIds;
  const parts = splitAmount(next.amount, Math.max(1, projectIds.length));
  return { done: false, nextBillingDate: next.at, amount: next.amount, items: projectIds.map((campaignId, i) => ({ campaignId, amount: parts[i] })) };
}

/** How often a Ramadan day's declined gift is tried again within that day. */
export const RAMADAN_RETRY_MINUTES = 60;

/**
 * What a declined Ramadan day does next (owner, 2026-12-08): the same day's gift is tried again every
 * hour, from its scheduled time until that day ends in the donor's own city or it succeeds. When the
 * day ends unpaid the plan moves on to its next chosen day; the missed day is not charged later and the
 * plan is not stopped by it. (A hard decline, a card that is gone, still stops the plan in the caller.)
 *
 * Before this a Ramadan day used the monthly ladder (1 h, 6 h, 24 h): the 24-hour retry landed inside the
 * next day, and whenever a retry finally succeeded every day passed meanwhile was silently dropped.
 */
export type RamadanAfterDecline = { retryAt: Date } | { skipTo: RamadanAdvance };
export function ramadanAfterDecline(scheduleRule: unknown, startDate: string, fallbackProjectIds: string[], now: Date): RamadanAfterDecline {
  const rule = parseRamadanRule(scheduleRule);
  if (!rule) return { skipTo: { done: true, nextBillingDate: null } };
  // The day being attempted: the last chosen day whose charge time has come.
  const due = [...rule.days].reverse().find((d) => ramadanChargeAt(rule, startDate, d.day).getTime() <= now.getTime());
  const retryAt = new Date(now.getTime() + RAMADAN_RETRY_MINUTES * 60_000);
  if (!due) return { retryAt };
  // That civil day ends at local midnight of the donor's meridian, the same local clock the schedule uses.
  const [y, m, d] = ramadanDate(startDate, due.day).split("-").map(Number);
  const dayEnds = Date.UTC(y, m - 1, d + 1) - (rule.lng / 15) * 3_600_000;
  if (retryAt.getTime() < dayEnds) return { retryAt };
  return { skipTo: ramadanAdvance(scheduleRule, startDate, fallbackProjectIds, now) };
}

/**
 * Moves a plan when 1 Ramadan changes (moon sighting). Days already charged under the old date
 * are never charged again: the last charged day is read from lastBillingDate against the old
 * 1 Ramadan; the next remaining day is placed on the new calendar.
 */
export function ramadanRealign(scheduleRule: unknown, oldStart: string, newStart: string, lastBillingDate: Date | null, fallbackProjectIds: string[], now: Date): RamadanAdvance {
  const rule = parseRamadanRule(scheduleRule);
  if (!rule) return { done: true, nextBillingDate: null };
  let lastDay = 0;
  if (lastBillingDate) {
    const local = new Date(lastBillingDate.getTime() + (rule.lng / 15) * 3_600_000), [y, m, d] = oldStart.split("-").map(Number);
    lastDay = Math.floor((Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - Date.UTC(y, m - 1, d)) / 86_400_000) + 1;
  }
  const remaining = { ...(scheduleRule as object), days: rule.days.filter((day) => day.day > lastDay) };
  if (!remaining.days.length) return { done: true, nextBillingDate: null };
  return ramadanAdvance(remaining, newStart, fallbackProjectIds, now);
}
