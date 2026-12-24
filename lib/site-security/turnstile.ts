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
 * It fails open, but only where the attacker cannot cause the condition — a
 * Cloudflare 5xx, a network failure, our own timeout, a secret we have
 * misconfigured. Donations should not stop because Cloudflare is down. But a
 * fail-open a bot can trigger on demand is not a safety valve, it is the way
 * through: a 4xx (the token in that request is the visitor's), a 429 (rate
 * limiting, driven by the flood itself) and a replayed token all block. The
 * reasoning sits beside each branch below, because getting this boundary wrong
 * is how the check quietly stops checking.
 *
 * A missing token blocks too, once the key is set: a real visitor always gets
 * one from the widget, so its absence is itself the signal — and a bot would
 * otherwise just leave the field out.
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
  /** `confirmed` only when Cloudflare itself answered "human"; a fail-open is let through without it. */
  | { ok: true; confirmed?: true }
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

    /* The rule for failing open: do it only where the *attacker cannot cause the
       condition*. A 5xx means Cloudflare itself broke, and blocking every donation
       through an outage of theirs would be the wrong trade. Everything else here
       blocks:

       - 4xx means siteverify rejected the request, and the token in it is
         attacker-controlled (an oversized or malformed one can draw a 400 or 413).
       - 429 is rate limiting, which is driven by our own call volume — and under
         the card-testing attack this exists to stop, that volume is the bot's. A
         fail-open an attacker can trigger by flooding is not a safety valve, it is
         the bypass: flood until siteverify answers 429 and the gate opens for
         everyone. Both were flagged on PR #432; this one by the second review,
         after the first fix covered 4xx but let 429 through. */
    if (!res.ok) {
      if (res.status >= 500) {
        console.error(`[turnstile] verification skipped (fail-open): siteverify HTTP ${res.status}`);
        return { ok: true };
      }
      console.error(`[turnstile] rejecting token: siteverify HTTP ${res.status}`);
      return { ok: false, reason: "invalid_token" };
    }
    const data = (await res.json().catch(() => null)) as { success?: boolean; "error-codes"?: unknown } | null;
    if (data?.success === true) return { ok: true, confirmed: true };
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
    /* A network failure or our own 4s timeout. This stays fail-open, and it is the
       one place where the rule above ("only where the attacker cannot cause the
       condition") does not hold cleanly: enough flooding could in principle slow
       siteverify until this timer fires. It is kept open deliberately — a timeout
       is just as often our own network or a latency blip, and failing closed would
       take guest card donations down every time one happens. If this line ever
       starts firing in volume, that is the signal to revisit it; the velocity
       rules in ./donation-guard.ts are the layer meant to carry that load. */
    console.error("[turnstile] verification skipped (fail-open):", error instanceof Error ? error.message : "unknown");
    return { ok: true };
  }
}
