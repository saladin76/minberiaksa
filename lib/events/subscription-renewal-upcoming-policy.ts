/**
 * Pure logic for SUBSCRIPTION_RENEWAL_UPCOMING, split out from subscription-renewal-upcoming.ts so
 * it can be unit-tested without importing Prisma (mirrors donation-lapsed-policy.ts).
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight-to-midnight window for "exactly N days from now", in the server's clock. */
export function dayWindow(now: Date, daysFromNow: number): { start: Date; end: Date } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysFromNow, 0, 0, 0, 0);
  const end = new Date(start.getTime() + DAY_MS);
  return { start, end };
}

export function bump(reasons: Record<string, number>, key: string): void {
  reasons[key] = (reasons[key] ?? 0) + 1;
}
