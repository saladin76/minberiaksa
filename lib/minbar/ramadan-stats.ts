/**
 * Ramadan scheduling results for the dashboard, as a pure aggregation over plans and their
 * donations (the API route reads them; this file is tested without a database).
 */
import { ramadanChargeAt, ramadanDate, type RamadanSlot } from "../donations/ramadan-schedule";
export type StatsPlan = { id: string; status: string; hasCard: boolean; createdAt: Date; donorId: string | null; scheduleRule: unknown };
export type StatsDonation = {
  subscriptionId: string | null; status: string; amountUSD: number | null; billingReason?: string | null;
  /** When the charge actually happened  used to place it on the Ramadan calendar for collectedPerDay. */
  createdAt?: Date;
  /** Project split of a REAL charge (as recorded on the donation, not the plan's own target split). */
  items?: { campaignId: string; amountUSD: number | null }[];
};
export type RamadanStats = {
  confirmed: number; awaitingCard: number; stopped: number; ended: number; donors: number;
  scheduledTotal: number; collected: number; failedCharges: number;
  /** The one-unit card check taken when a schedule is confirmed: real money, outside the scheduled total. */
  verification: number;
  /** What schedules that are no longer running collected; kept apart so it does not read as progress of the current ones. */
  endedCollected: number;
  perDay: number[]; slot: { fajr: number; maghrib: number }; intent: { self: number; parents: number; other: number };
  /** What was actually charged on each Ramadan day  any plan, running or not; the $1 card check excluded, same as `collected`. */
  collectedPerDay: number[];
  projects: { id: string; total: number }[];
  /** Real charges per project (same scope as collectedPerDay), alongside each project's expected `total` above. */
  collectedByProject: { id: string; total: number }[];
};

type Rule = { days?: { day: number; amount: number }[]; slot?: string; intent?: string; projectIds?: string[]; lat?: unknown; lng?: unknown };
const asRule = (value: unknown): Rule => (value && typeof value === "object" ? (value as Rule) : {});

/** Which Ramadan day (1-30) a real charge's date falls on, by whole UTC calendar days since 1 Ramadan.
 * Fallback only (see matchScheduledDay): a plan with no stored lat/lng/slot to recompute its real
 * charge times from. null outside the 30 days. */
function ramadanDayNumber(startDate: string, at: Date): number | null {
  const [y, m, d] = startDate.split("-").map(Number);
  const start = Date.UTC(y, m - 1, d);
  const atUTC = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  const n = Math.round((atUTC - start) / 86_400_000) + 1;
  return n >= 1 && n <= 30 ? n : null;
}

/**
 * Which of a plan's scheduled days a real charge actually belongs to  the SAME window the
 * scheduler itself uses (ramadan-billing.ts's ramadanAfterDecline): a day's charge may retry,
 * hourly, from its own scheduled instant up to that day's own local midnight in the donor's
 * meridian, and never later  once that midnight passes the plan moves on and the day is never
 * retried again. So a charge belongs to day n exactly when it falls in
 * [scheduled instant of day n, local midnight ending day n).
 *
 * Earlier this matched to whichever scheduled instant was simply CLOSEST in absolute time, which
 * read a same-day retry more than ~12h late as the *next* day's charge instead (caught in review
 * on PR #369, a second time): day n+1's own instant, ~24h after day n's, was nearer. Days are
 * ~24h apart and PRAYER times a few hours into (fajr) or out of (maghrib) the civil day, so a
 * UTC-date-based naive guess can also misplace or drop a charge whose instant crosses UTC
 * midnight (the first thing review caught here)  which is why this is computed from the
 * donor's own lat/lng, exactly as the charge itself was scheduled.
 */
function matchScheduledDay(days: { day: number; amount: number }[], slot: unknown, lat: unknown, lng: unknown, startDate: string, at: Date): number | null {
  if (slot !== "fajr" && slot !== "maghrib") return null;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const ordered = [...days].filter((d) => Number.isInteger(d?.day) && d.day >= 1 && d.day <= 30).sort((a, b) => a.day - b.day);
  for (const d of ordered) {
    const chargedAt = ramadanChargeAt({ kind: "ramadan", hijriYear: 0, days, slot: slot as RamadanSlot, lat, lng }, startDate, d.day);
    if (chargedAt.getTime() > at.getTime()) continue; // a charge can't happen before its own scheduled time
    const [y, m, dd] = ramadanDate(startDate, d.day).split("-").map(Number);
    const dayEnds = Date.UTC(y, m - 1, dd + 1) - (lng / 15) * 3_600_000; // this day's own local midnight, same bound the retry ladder stops at
    if (at.getTime() < dayEnds) return d.day;
  }
  return null;
}

/** `startDate` is 1 Ramadan ("YYYY-MM-DD"), to place a real charge's date on the 30-day calendar. Omit it (e.g. an old caller, or tests not exercising the new breakdowns) and both new breakdowns come back all zero  never a crash. */
export function ramadanStats(plans: StatsPlan[], donations: StatsDonation[], startDate?: string): RamadanStats {
  const confirmedPlans = plans.filter((p) => p.hasCard && p.status === "ACTIVE");
  const perDay = Array.from({ length: 30 }, () => 0);
  const slot = { fajr: 0, maghrib: 0 }, intent = { self: 0, parents: 0, other: 0 };
  const projects = new Map<string, number>();
  let scheduledTotal = 0;
  for (const plan of confirmedPlans) {
    const rule = asRule(plan.scheduleRule), days = Array.isArray(rule.days) ? rule.days : [];
    const ids = Array.isArray(rule.projectIds) && rule.projectIds.length ? rule.projectIds : [];
    for (const d of days) {
      if (!Number.isInteger(d?.day) || d.day < 1 || d.day > 30 || !Number.isFinite(d.amount)) continue;
      perDay[d.day - 1] += d.amount; scheduledTotal += d.amount;
      for (const id of ids) projects.set(id, (projects.get(id) ?? 0) + d.amount / ids.length);
    }
    if (rule.slot === "fajr") slot.fajr += 1; else slot.maghrib += 1;
    if (rule.intent === "parents") intent.parents += 1; else if (rule.intent === "other") intent.other += 1; else intent.self += 1;
  }
  const ids = new Set(plans.map((p) => p.id));
  const mine = donations.filter((d) => d.subscriptionId && ids.has(d.subscriptionId));
  const round = (v: number) => Math.round(v * 100) / 100;
  const running = new Set(confirmedPlans.map((p) => p.id)), paid = mine.filter((d) => d.status === "PAID");
  const sum = (rows: StatsDonation[]) => round(rows.reduce((s, d) => s + (d.amountUSD ?? 0), 0));

  // Real charges, any plan (running or finished)  retrospective ("what actually came in on day n"),
  // unlike `perDay` above which is only the CURRENT schedule of still-running plans. The $1 card
  // check is excluded, same as `collected`, so it never reads as a day's or a project's donation.
  const realCharges = paid.filter((d) => d.billingReason !== null);
  const planById = new Map(plans.map((p) => [p.id, p]));
  const collectedPerDay = Array.from({ length: 30 }, () => 0);
  if (startDate) for (const d of realCharges) {
    if (!d.createdAt) continue;
    const planRule = d.subscriptionId ? asRule(planById.get(d.subscriptionId)?.scheduleRule) : {};
    const days = Array.isArray(planRule.days) ? planRule.days : [];
    const n = matchScheduledDay(days, planRule.slot, planRule.lat, planRule.lng, startDate, d.createdAt) ?? ramadanDayNumber(startDate, d.createdAt);
    if (n) collectedPerDay[n - 1] += d.amountUSD ?? 0;
  }
  const collectedProjects = new Map<string, number>();
  for (const d of realCharges) for (const item of d.items ?? []) {
    if (!item.campaignId) continue;
    collectedProjects.set(item.campaignId, (collectedProjects.get(item.campaignId) ?? 0) + (item.amountUSD ?? 0));
  }

  return {
    confirmed: confirmedPlans.length,
    awaitingCard: plans.filter((p) => !p.hasCard && p.status === "ACTIVE").length,
    stopped: plans.filter((p) => p.status === "PAYMENT_FAILED").length,
    ended: plans.filter((p) => p.status === "CANCELLED" && p.hasCard).length,
    donors: new Set(confirmedPlans.map((p) => p.donorId).filter(Boolean)).size,
    scheduledTotal: round(scheduledTotal),
    // "Collected" is the scheduled days paid by the schedules still running. It used to add the card checks and
    // every finished schedule too, so 9 was shown where the running schedule had collected 4 (review, 2026-12-08).
    collected: sum(paid.filter((d) => running.has(d.subscriptionId!) && d.billingReason !== null)),
    verification: sum(paid.filter((d) => running.has(d.subscriptionId!) && d.billingReason === null)),
    endedCollected: sum(paid.filter((d) => !running.has(d.subscriptionId!))),
    failedCharges: mine.filter((d) => d.status === "FAILED").length,
    perDay: perDay.map(round), slot, intent,
    collectedPerDay: collectedPerDay.map(round),
    projects: [...projects].map(([id, total]) => ({ id, total: round(total) })).sort((a, b) => b.total - a.total),
    collectedByProject: [...collectedProjects].map(([id, total]) => ({ id, total: round(total) })).sort((a, b) => b.total - a.total),
  };
}
