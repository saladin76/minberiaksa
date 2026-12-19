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

/**
 * Cloudflare error codes that are *our* problem or Cloudflare's, never the visitor's.
 * These fail open: a misconfigured secret or a Cloudflare incident must not stop
 * donations. Everything else Cloudflare reports — `invalid-input-response`,
 * `missing-input-response`, `bad-request` and above all `timeout-or-duplicate`
 * (a replayed token) — is a real visitor-side failure and blocks.
 */
const FAIL_OPEN_CODES = new Set(["internal-error", "invalid-input-secret", "missing-input-secret"]);

/**
 * Cloudflare caps a token at 2048 characters. The value is attacker-controlled, so
 * anything longer is refused here rather than forwarded: an oversized or malformed
 * body can make siteverify answer 4xx, and a 4xx must never read as a pass (below).
 */
const MAX_TOKEN_LENGTH = 2048;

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
  if (token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: "invalid_token" };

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

    /* Only Cloudflare's own trouble fails open: 5xx, and 429 when we are being rate
       limited. A 4xx means siteverify rejected the *request*, and since the token in
       it is attacker-controlled (an oversized or malformed one can draw a 400 or
       413), treating that as a pass would hand a bot a way straight through the gate
       — which is what an earlier version of this did, flagged on PR #432. */
    if (!res.ok) {
      if (res.status >= 500 || res.status === 429) {
        console.error(`[turnstile] verification skipped (fail-open): siteverify HTTP ${res.status}`);
        return { ok: true };
      }
      console.error(`[turnstile] rejecting token: siteverify HTTP ${res.status}`);
      return { ok: false, reason: "invalid_token" };
    }
    const data = (await res.json().catch(() => null)) as { success?: boolean; "error-codes"?: unknown } | null;
    if (data?.success === true) return { ok: true };
    if (data == null) {
      console.error("[turnstile] verification skipped (fail-open): unparsable siteverify body");
      return { ok: true };
    }
    const codes = Array.isArray(data["error-codes"]) ? data["error-codes"].map(String) : [];
    if (codes.some((code) => FAIL_OPEN_CODES.has(code))) {
      console.error(`[turnstile] verification skipped (fail-open): ${codes.join(", ")}`);
      return { ok: true };
    }
    return { ok: false, reason: "invalid_token" };
  } catch (error) {
    console.error("[turnstile] verification skipped (fail-open):", error instanceof Error ? error.message : "unknown");
    return { ok: true };
  }
}
