/**
 * Where the calendar puts 1 Ramadan of a Hijri year (Umm al-Qura), as YYYY-MM-DD.
 * The settings page compares the typed date with it: a test value left in place (7 December 2026 for
 * a Ramadan that begins in February 2027) starts charging real donors months early, and nothing on
 * the page said so (review, 2026-12-08). A sighting can move the day by one or two; not by weeks.
 */
export function expectedRamadanStart(hijriYear: number): string | null {
  if (!Number.isInteger(hijriYear) || hijriYear < 1400 || hijriYear > 1600) return null;
  const parts = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });
  const DAY = 86_400_000, near = Date.UTC(2027, 1, 8) + (hijriYear - 1448) * 354.367 * DAY;
  for (let i = -25; i <= 25; i++) {
    const day = new Date(near + i * DAY);
    const p = Object.fromEntries(parts.formatToParts(day).map((x) => [x.type, x.value]));
    if (Number(p.month) === 9 && Number(p.day) === 1 && parseInt(String(p.year), 10) === hijriYear) return day.toISOString().slice(0, 10);
  }
  return null;
}

/** Days between the typed start and the calendar's; null when either is unknown. */
export function ramadanStartDriftDays(startDate: string, hijriYear: number): number | null {
  const expected = expectedRamadanStart(hijriYear), typed = Date.parse(`${startDate}T00:00:00Z`);
  if (!expected || Number.isNaN(typed)) return null;
  return Math.round((typed - Date.parse(`${expected}T00:00:00Z`)) / 86_400_000);
}
