import { clientKey, hit, reset } from "@/lib/ai/concierge/rate-limit";

/**
 * Brakes for the public account endpoints. Same per-instance limiter the card
 * brakes use (see `lib/ai/concierge/rate-limit.ts`): enough to stop a script
 * guessing passwords or mass-mailing verification emails from one place.
 */
export const AUTH_LIMITS = {
  loginPerEmail: { limit: 10, windowMs: 15 * 60_000 },
  loginPerIp: { limit: 60, windowMs: 15 * 60_000 },
  registerPerIp: { limit: 10, windowMs: 60 * 60_000 },
  resendPerIp: { limit: 10, windowMs: 60 * 60_000 },
  verifyPerEmail: { limit: 10, windowMs: 15 * 60_000 },
  trackingPerIp: { limit: 120, windowMs: 60_000 },
} as const;

export type Brake = { limit: number; windowMs: number };

export function checkBrake(scope: string, id: string, brake: Brake): { ok: true } | { ok: false; retryAfterSeconds: number } {
  const r = hit(`${scope}:${id}`, brake.limit, brake.windowMs);
  return r.ok ? { ok: true } : { ok: false, retryAfterSeconds: r.retryAfterSeconds };
}

export function checkIpBrake(headers: Pick<Headers, "get">, scope: string, brake: Brake) {
  const h = headers as Headers;
  return checkBrake(scope, clientKey(h, "ip").slice(3), brake);
}

export function clearBrake(scope: string, id: string): void {
  reset(`${scope}:${id}`);
}

/** Headers of the request NextAuth hands to `authorize` (a plain object or a Headers). */
export function headersFromAuthRequest(req: unknown): Headers {
  const raw = (req as { headers?: unknown } | undefined)?.headers;
  if (raw instanceof Headers) return raw;
  const out = new Headers();
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string") out.set(k, v);
    }
  }
  return out;
}

export function tooManyResponse(retryAfterSeconds: number, body: Record<string, unknown> = { error: "RATE_LIMITED" }) {
  return new Response(JSON.stringify({ ...body, waitSeconds: retryAfterSeconds }), {
    status: 429,
    headers: { "content-type": "application/json", "retry-after": String(retryAfterSeconds), "cache-control": "no-store" },
  });
}
