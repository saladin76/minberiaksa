/**
 * Sends ONE harmless activation event (default PageView) to every Meta pixel configured on the site,
 * the primary and each enabled extra, so a newly added pixel shows as active in Events Manager and can be
 * picked in Ads Manager before real visitors from its country have arrived.
 *
 *   cd ~/minberiaksa-release-final
 *   node --import tsx scripts/ping-meta-pixels.ts                          # dry run: lists the pixels, sends nothing
 *   node --import tsx scripts/ping-meta-pixels.ts --send --test-code 1402727936885345=TEST111 --test-code 1068658354939165=TEST222
 *                                                                          # Test Events tab only, never real data
 *   node --import tsx scripts/ping-meta-pixels.ts --send                   # one real PageView per pixel
 *   node --import tsx scripts/ping-meta-pixels.ts --send --events PageView,ViewContent
 *   node --import tsx scripts/ping-meta-pixels.ts --send --events all --allow-donate
 *
 * Every pixel has its own Test Events code (Events Manager, Test Events tab), so test mode takes one
 * `--test-code PIXEL_ID=CODE` per pixel. In test mode a pixel with no code is skipped, never sent for real.
 *
 * Meta only: TikTok and X extra pixels have no server token here, so they activate on real browser visits.
 * Allowed events: the money-free funnel events (PageView, ViewContent, AddToCart, InitiateCheckout,
 * AddPaymentInfo) and Donate. Donate is the site's custom conversion event: Meta only lists a custom event
 * as selectable for a campaign after the pixel has received it once, so it can be seeded, but only with
 * `--allow-donate` on a real send, always with value 0 so no revenue is added. Purchase and DonateFailed are
 * refused: Purchase feeds revenue and ROAS, DonateFailed would count a failure that never happened.
 * `--events all` means the five funnel events, plus Donate when `--allow-donate` is given.
 * Every event is stamped action_source "other" and its event_id is fixed per pixel, event and day, so
 * re-running the same day does not double count.
 * Uses the saved Conversion API token (it must have access to every pixel: a System User token);
 * the token is never printed.
 */
import { createHash } from "node:crypto";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd(), false);

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const optionAll = (name: string) => args.flatMap((value, i) => (value === `--${name}` && args[i + 1] && !args[i + 1]!.startsWith("--") ? [args[i + 1]!] : []));
const option = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith("--") ? args[i + 1]! : null; };
const FUNNEL = ["PageView", "ViewContent", "AddToCart", "InitiateCheckout", "AddPaymentInfo"];
const ALLOWED = [...FUNNEL, "Donate"];
const API_VERSION = "v21.0";

async function main() {
  const send = flag("send");
  const testCodes = new Map<string, string>();
  for (const entry of optionAll("test-code")) {
    const [pixelId, code] = entry.split("=");
    if (!pixelId || !code || !/^\d{5,20}$/.test(pixelId) || !/^[A-Za-z0-9_-]{3,40}$/.test(code)) throw new Error("--test-code must look like PIXEL_ID=CODE (each pixel has its own code in Events Manager > Test Events)");
    testCodes.set(pixelId, code);
  }
  const testMode = testCodes.size > 0;
  const allowDonate = flag("allow-donate");
  const requested = (option("events") ?? "PageView").split(",").map(item => item.trim()).filter(Boolean);
  const events = requested.flatMap(name => (name === "all" ? [...FUNNEL, ...(allowDonate ? ["Donate"] : [])] : [name]));
  const rejected = events.filter(name => !ALLOWED.includes(name));
  if (!events.length || rejected.length) throw new Error(`--events accepts only ${ALLOWED.join(", ")} (got: ${rejected.join(", ") || "nothing"})`);
  if (send && !testMode && events.includes("Donate") && !allowDonate) throw new Error("Donate on a real send needs --allow-donate (it is sent with value 0, one event per pixel per day). Use --test-code first to check it in Test Events.");

  const { getMetaCapiCredentialsFromSettings, getMetaExtraTargets } = await import("../lib/tracking/tracking-settings");
  const { prisma } = await import("../lib/prisma");
  try {
    const credentials = await getMetaCapiCredentialsFromSettings();
    const extras = await getMetaExtraTargets();
    const pixels: Array<{ pixelId: string; role: string; rule: string }> = [];
    if (credentials) pixels.push({ pixelId: credentials.pixelId, role: "primary", rule: "all" });
    for (const extra of extras) {
      if (pixels.some(item => item.pixelId === extra.pixelId)) continue;
      pixels.push({ pixelId: extra.pixelId, role: "extra", rule: extra.countryMode === "all" ? "all" : `${extra.countryMode}:${extra.countries.join("+")}` });
    }
    if (!credentials) {
      console.log(JSON.stringify({ ok: false, reason: "no Meta Conversion API token or primary pixel saved", pixels: pixels.length }, null, 2));
      return;
    }
    const day = new Date().toISOString().slice(0, 10);
    const results: Array<Record<string, unknown>> = [];
    for (const pixel of pixels) {
      for (const eventName of events) {
        if (!send) { results.push({ pixel: pixel.pixelId, role: pixel.role, rule: pixel.rule, event: eventName, status: "dry-run", ...(testMode ? { testCode: testCodes.has(pixel.pixelId) ? "given" : "missing" } : {}) }); continue; }
        const testCode = testCodes.get(pixel.pixelId);
        if (testMode && !testCode) { results.push({ pixel: pixel.pixelId, role: pixel.role, rule: pixel.rule, event: eventName, status: "skipped-no-test-code" }); continue; }
        const payload: Record<string, unknown> = {
          data: [{
            event_name: eventName,
            event_time: Math.floor(Date.now() / 1000),
            event_id: `pixel_activation_${pixel.pixelId}_${eventName}_${day}`,
            action_source: "other",
            custom_data: eventName === "PageView" ? undefined : { currency: "USD", value: 0, content_type: "product", content_name: "pixel activation", ...(eventName === "Donate" ? { content_category: "donation", status: "activation" } : {}) },
            user_data: { external_id: [createHash("sha256").update(`pixel-activation-${pixel.pixelId}`).digest("hex")] },
          }],
          ...(testCode ? { test_event_code: testCode } : {}),
        };
        try {
          const response = await fetch(`https://graph.facebook.com/${API_VERSION}/${pixel.pixelId}/events?access_token=${encodeURIComponent(credentials.accessToken)}`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000),
          });
          const body = (await response.json().catch(() => ({}))) as { events_received?: number; error?: { message?: string } };
          const accepted = response.ok && Number(body.events_received) > 0;
          results.push({ pixel: pixel.pixelId, role: pixel.role, rule: pixel.rule, event: eventName, status: accepted ? "accepted" : "rejected", ...(accepted ? {} : { reason: body.error?.message ?? `HTTP ${response.status}` }) });
        } catch (error) {
          results.push({ pixel: pixel.pixelId, role: pixel.role, rule: pixel.rule, event: eventName, status: "network-error", reason: error instanceof Error ? error.message : "unknown" });
        }
      }
    }
    console.log(JSON.stringify({ mode: !send ? "dry-run" : testMode ? "test-events-only" : "real", pixels: pixels.length, results }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
