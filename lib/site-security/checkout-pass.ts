import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * A pass the checkout page asks for when it opens and hands back with the
 * order. It is signed, so it cannot be made up the way the visit identifier
 * can; it is worth nothing in its first seconds, because nobody types a card
 * number that fast; and it is spent once (see payment-risk.ts).
 */
export const PASS_MIN_AGE_MS = 3000;
export const PASS_MAX_AGE_MS = 3 * 3_600_000;

const sign = (payload: string, secret: string) => createHmac("sha256", secret).update("mcp:" + payload).digest("base64url");

export function issueCheckoutPass(now: number, secret: string): string {
  if (secret.length < 20) throw new Error("PASS_KEY_UNAVAILABLE");
  const payload = `${now}.${randomBytes(16).toString("hex")}`;
  return `${payload}.${sign(payload, secret)}`;
}

/** The pass's one-time id when it is genuine and of a usable age, otherwise null. */
export function readCheckoutPass(value: unknown, now: number, secret: string): string | null {
  if (typeof value !== "string" || value.length > 200 || secret.length < 20) return null;
  const match = /^(\d{13})\.([a-f0-9]{32})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!match) return null;
  const expected = Buffer.from(sign(`${match[1]}.${match[2]}`, secret)), got = Buffer.from(match[3]);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  const age = now - Number(match[1]);
  return age >= PASS_MIN_AGE_MS && age <= PASS_MAX_AGE_MS ? match[2] : null;
}
