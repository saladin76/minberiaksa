import "server-only";

/**
 * Cloudflare Turnstile verification for guest card checkouts.
 *
 * Added 2026-12-19 after a card-testing bot flooded the donation form with
 * thousands of failed $100/month CARD attempts from a large, distributed set
 * of IPs (so IP-based blocking alone was not viable — see the DonationGuard
 * velocity rules in `./donation-guard.ts`, which are IP/device/email/phone
 * based and complement this, not replace it).
 *
 * Fail-open by design, consistent with the rest of this module: if
 * Cloudflare's verification endpoint errors or times out, the donation is
 * allowed through rather than blocking real donors because of an outage on
 * our side. A missing or malformed token from the browser, however, is
 * always rejected — a real visitor always gets one from the widget; its
 * absence is itself the bot signal.
 */

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 4000;

export type TurnstileCheck =
  | { ok: true }
  | { ok: false; reason: "missing_token" | "invalid_token" };

function secret(): string {
  return process.env.TURNSTILE_SECRET_KEY ?? "";
}

/** True once a secret key is configured; lets callers no-op cleanly before the env var is set. */
export function turnstileConfigured(): boolean {
  return secret().length > 0;
}

/**
 * Verify a Turnstile token from the browser widget. Pass the request's client IP
 * when available — Cloudflare uses it only as a corroborating signal, not a requirement.
 */
export async function verifyTurnstileToken(token: unknown, remoteIp?: string | null): Promise<TurnstileCheck> {
  if (!turnstileConfigured()) return { ok: true }; // not configured yet: never block on a half-finished rollout
  if (typeof token !== "string" || token.trim().length < 10) return { ok: false, reason: "missing_token" };

  const params = new URLSearchParams({ secret: secret(), response: token });
  if (remoteIp) params.set("remoteip", remoteIp);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    const data = (await res.json().catch(() => null)) as { success?: boolean } | null;
    if (data?.success === true) return { ok: true };
    return { ok: false, reason: "invalid_token" };
  } catch (error) {
    console.error("[turnstile] verification skipped (fail-open):", error instanceof Error ? error.message : "unknown");
    return { ok: true };
  }
}
