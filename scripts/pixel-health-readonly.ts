/**
 * Read-only: what did each Meta pixel actually receive in the last N hours (default 24)?
 *
 *   cd ~/minberiaksa-release-final
 *   node --import tsx scripts/pixel-health-readonly.ts              # last 24 h
 *   node --import tsx scripts/pixel-health-readonly.ts --hours 48
 *
 * For every pixel saved in the tracking settings it asks Meta (GET only) for the pixel's own received-events stats
 * and prints, per pixel: last fired time, events by name, and a verdict:
 *   OK                      real traffic is arriving (more than our one-per-day activation event)
 *   ONLY_ACTIVATION         only the activation pings arrived: no real traffic reached this pixel in the window
 *   NO_EVENTS               nothing arrived at all
 *   NO_DONATE               funnel traffic arrives but no Donate event yet
 *   SCOPED_ABOVE_PRIMARY    a country-scoped pixel received MORE PageViews than the primary (all-countries) pixel: mixing
 *   UNREADABLE              Meta refused the read (reason shown); this does NOT mean the pixel is broken
 * Also compares each single-country pixel's Donate count with the paid donations of that country in the same window.
 *
 * Uses the saved Conversion API token (never printed). No writes, no events sent, no database writes.
 * Browser + server events are both counted by Meta here; our daily activation ping adds 1 per event name.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd(), false);

const args = process.argv.slice(2);
const hoursIndex = args.indexOf("--hours");
const hours = hoursIndex >= 0 ? Number(args[hoursIndex + 1]) : 24;
if (!Number.isFinite(hours) || hours < 1 || hours > 168) throw new Error("--hours must be between 1 and 168");
const API_VERSION = "v21.0";
const FUNNEL = ["PageView", "ViewContent", "AddToCart", "InitiateCheckout", "AddPaymentInfo"];

type Counts = Record<string, number>;

async function graph(path: string, token: string): Promise<{ ok: boolean; body: Record<string, unknown>; reason?: string }> {
  try {
    const sep = path.includes("?") ? "&" : "?";
    const response = await fetch(`https://graph.facebook.com/${API_VERSION}/${path}${sep}access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(20_000) });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) return { ok: false, body, reason: String((body.error as { message?: string } | undefined)?.message ?? `HTTP ${response.status}`).slice(0, 160) };
    return { ok: true, body };
  } catch (error) {
    return { ok: false, body: {}, reason: error instanceof Error ? error.message.slice(0, 160) : "network error" };
  }
}

async function main() {
  const { getMetaCapiCredentialsFromSettings, getMetaExtraTargets } = await import("../lib/tracking/tracking-settings");
  const { prisma } = await import("../lib/prisma");
  try {
    const credentials = await getMetaCapiCredentialsFromSettings();
    if (!credentials) { console.log(JSON.stringify({ ok: false, reason: "no Meta Conversion API token or primary pixel saved" }, null, 2)); return; }
    const extras = await getMetaExtraTargets();
    const pixels: Array<{ id: string; role: string; rule: string; countries: string[]; mode: string }> = [
      { id: credentials.pixelId, role: "primary", rule: "all", countries: [], mode: "all" },
    ];
    for (const extra of extras) {
      if (pixels.some(p => p.id === extra.pixelId)) continue;
      pixels.push({ id: extra.pixelId, role: "extra", rule: extra.countryMode === "all" ? "all" : `${extra.countryMode}:${extra.countries.join("+")}`, countries: extra.countries, mode: extra.countryMode });
    }

    const end = Math.floor(Date.now() / 1000);
    const start = end - Math.floor(hours * 3600);
    const since = new Date(start * 1000);

    const perPixel = new Map<string, { counts: Counts; lastFired: string | null; name: string | null; error?: string }>();
    for (const pixel of pixels) {
      const info = await graph(`${pixel.id}?fields=name,last_fired_time`, credentials.accessToken);
      const stats = await graph(`${pixel.id}/stats?aggregation=event&start_time=${start}&end_time=${end}`, credentials.accessToken);
      if (!stats.ok) { perPixel.set(pixel.id, { counts: {}, lastFired: null, name: null, error: stats.reason ?? info.reason }); continue; }
      const counts: Counts = {};
      for (const bucket of (stats.body.data as Array<{ data?: Array<{ value?: string; count?: number }> }> | undefined) ?? []) {
        for (const row of bucket.data ?? []) if (row.value) counts[row.value] = (counts[row.value] ?? 0) + Number(row.count ?? 0);
      }
      perPixel.set(pixel.id, { counts, lastFired: info.ok ? String(info.body.last_fired_time ?? "") || null : null, name: info.ok ? String(info.body.name ?? "") || null : null });
    }

    const primaryPageViews = perPixel.get(credentials.pixelId)?.counts.PageView ?? 0;
    const paid = await prisma.donation.groupBy({ by: ["donorCountryCode"], where: { status: "PAID", paidAt: { gte: since } }, _count: { _all: true } });
    const paidByCountry = new Map(paid.map(row => [String(row.donorCountryCode ?? "").toUpperCase(), row._count._all]));

    const report = pixels.map(pixel => {
      const data = perPixel.get(pixel.id)!;
      const funnel = FUNNEL.reduce((sum, name) => sum + (data.counts[name] ?? 0), 0);
      const donate = data.counts.Donate ?? 0;
      let verdict: string;
      if (data.error) verdict = "UNREADABLE";
      else if (!Object.keys(data.counts).length) verdict = "NO_EVENTS";
      else if (funnel <= FUNNEL.length && donate <= 1) verdict = "ONLY_ACTIVATION";
      else if (pixel.role === "extra" && pixel.mode === "only" && (data.counts.PageView ?? 0) > primaryPageViews && primaryPageViews > 0) verdict = "SCOPED_ABOVE_PRIMARY";
      else if (donate === 0) verdict = "NO_DONATE";
      else verdict = "OK";
      const single = pixel.mode === "only" && pixel.countries.length === 1 ? pixel.countries[0]!.toUpperCase() : null;
      return {
        pixel: pixel.id, role: pixel.role, rule: pixel.rule, name: data.name, verdict,
        lastFired: data.lastFired, events: data.counts,
        ...(single ? { paidDonationsFromThisCountry: paidByCountry.get(single) ?? 0, donateEventsOnThisPixel: donate } : {}),
        ...(data.error ? { reason: data.error } : {}),
      };
    });

    const tally: Counts = {};
    for (const row of report) tally[row.verdict] = (tally[row.verdict] ?? 0) + 1;
    console.log(JSON.stringify({
      window: { hours, since: since.toISOString() },
      summary: tally,
      pixels: report,
      note: "Meta counts browser and server events together, plus our daily activation ping (1 per event name). Donate on a country pixel is compared with paid donations by donor profile country; the server fan-out uses the IP country first, so small differences are normal. A country pixel with ONLY_ACTIVATION just means no visitors from that country arrived (or none consented).",
    }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
