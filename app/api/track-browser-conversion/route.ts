import { NextRequest, NextResponse } from "next/server";
import { AUTH_LIMITS, checkIpBrake, tooManyResponse } from "@/lib/security/auth-limits";
import { recordConversionEvent, type ConversionChannel, type ConversionPlatform } from "@/lib/tracking/conversion-event-log";

export const dynamic = "force-dynamic";

/**
 * This endpoint is called from the browser, so its body is attacker-controlled: `platform` and
 * `channel` were passed straight through to a typed column with `|| "META"` as the only check, which
 * accepted any string at all. Anything unrecognised is now recorded under the safe default rather
 * than written as a platform the rest of the system cannot interpret.
 */
const PLATFORMS: readonly ConversionPlatform[] = ["META", "GA4", "GOOGLE_ADS", "TIKTOK", "X", "VERCEL"];

function platformFrom(value: unknown): ConversionPlatform {
  return PLATFORMS.includes(value as ConversionPlatform) ? (value as ConversionPlatform) : "META";
}

function channelFrom(value: unknown): ConversionChannel {
  return value === "server" ? "server" : "browser";
}

function statusFrom(value: unknown) {
  if (value === "SENT" || value === "SKIPPED" || value === "FAILED") return value;
  return "PENDING";
}

/** Largest browser-supplied `response` we keep, in JSON characters. */
const MAX_RESPONSE_CHARS = 2000;

function boundedResponse(value: unknown): unknown {
  if (value == null) return null;
  try {
    return JSON.stringify(value).length <= MAX_RESPONSE_CHARS ? value : { truncated: true };
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const brake = checkIpBrake(request.headers, "browser-conversion-ip", AUTH_LIMITS.trackingPerIp);
  if (!brake.ok) return tooManyResponse(brake.retryAfterSeconds, { ok: false });
  const body = await request.json().catch(() => null) as null | {
    donationId?: string;
    eventId?: string;
    eventName?: string;
    platform?: string;
    channel?: string;
    status?: unknown;
    value?: number;
    currency?: string;
    error?: string | null;
    response?: unknown;
  };

  const donationId = typeof body?.donationId === "string" ? body.donationId.trim() : "";
  const eventId = typeof body?.eventId === "string" ? body.eventId.trim() : "";
  if (!donationId || !eventId) {
    return NextResponse.json({ ok: false, error: "missing donationId or eventId" }, { status: 400 });
  }
  if (!/^[a-f0-9]{24}$/i.test(donationId) || eventId.length > 128) {
    return NextResponse.json({ ok: false, error: "invalid donationId or eventId" }, { status: 400 });
  }

  await recordConversionEvent({
    donationId,
    eventId,
    eventName: typeof body?.eventName === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(body.eventName) ? body.eventName : "Donate",
    platform: platformFrom(body?.platform),
    channel: channelFrom(body?.channel),
    status: statusFrom(body?.status),
    value: typeof body?.value === "number" ? body.value : undefined,
    currency: typeof body?.currency === "string" && /^[A-Za-z]{3}$/.test(body.currency) ? body.currency.toUpperCase() : undefined,
    /* `attempts` is not part of RecordConversionEventInput  the log increments it itself with `$inc`,
       so this was silently dropped. */
    error: typeof body?.error === "string" ? body.error.slice(0, 800) : null,
    request: { source: "browser", userAgent: request.headers.get("user-agent") },
    response: boundedResponse(body?.response),
  });

  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
