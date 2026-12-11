/**
 * Which day of Ramadan (1..30) a civil date falls on, given 1 Ramadan's own
 * civil date  or null outside that window. Pure and UI-free so the Ramadan
 * landing page's "today" door highlight and plain unit tests can share one
 * implementation without pulling in the page component (which is a client
 * component, and the integration-settings test build compiles plain .ts
 * modules only, with no JSX transform configured).
 */
export function ramadanDayToday(startDate: string): number | null {
  const [y, m, d] = startDate.split("-").map(Number);
  const start = Date.UTC(y, m - 1, d);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const n = Math.floor((today - start) / 86_400_000) + 1;
  return n >= 1 && n <= 30 ? n : null;
}
