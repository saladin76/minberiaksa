/**
 * Which card payments may skip 3D Secure (owner, 2026-12-25: "2D for the
 * ordinary donor, 3D for the suspicious one").
 *
 * 2D has to be earned. Every signal must be present and clean; anything
 * missing, unknown or failed means 3D. Nobody is refused here: the worst that
 * happens to a real donor is one extra step at their own bank.
 */
export type PaymentRiskSignals = {
  /** A signed-in donor with a settled donation. */
  provenAccount: boolean;
  /** The signed cookie given after a settled donation in this browser. Copyable, so weaker than an account. */
  provenBrowser: boolean;
  signedIn: boolean;
  /** The site-wide alarm in card-attack.ts. */
  attack: boolean;
  /** Turnstile answered "human". False when it was skipped because Cloudflare did not answer. */
  robotCheckPassed: boolean;
  /** The order carried a fresh, unused pass from our own checkout page. */
  checkoutPass: boolean;
  /** The visitor's country has settled donations lately. */
  familiarCountry: boolean;
  /** Other donors with an unpaid order for the same amount from an identical browser in the last minutes. */
  lookalikes: number;
  /** This donor already had a card refused today. */
  recentDecline: boolean;
};

export type RiskReason = "attack" | "recent_decline" | "lookalikes" | "robot_check" | "checkout_pass" | "unfamiliar_country" | "check_failed";

export const LOOKALIKE_LIMIT = 3;

export function riskReasons(s: PaymentRiskSignals): RiskReason[] {
  /* A refused 2D payment is retried in 3D whoever the donor is: it is often
     the missing authentication that the issuer objected to. */
  const reasons: RiskReason[] = s.recentDecline ? ["recent_decline"] : [];
  if (s.provenAccount) return reasons;
  if (s.attack) reasons.push("attack");
  if (s.provenBrowser) return reasons;
  if (s.lookalikes >= LOOKALIKE_LIMIT) reasons.push("lookalikes");
  if (!s.familiarCountry) reasons.push("unfamiliar_country");
  // Both belong to the guest form; a signed-in donor is never shown either.
  if (!s.signedIn && !s.robotCheckPassed) reasons.push("robot_check");
  if (!s.signedIn && !s.checkoutPass) reasons.push("checkout_pass");
  return reasons;
}

type Order = { donorId: string; totalAmount: number; currency: string };
type Neighbour = { donorId: string; paidAt: Date | null; attribution: unknown };

const userAgentOf = (attribution: unknown): string => {
  const value = attribution && typeof attribution === "object" ? (attribution as Record<string, unknown>).user_agent : null;
  return typeof value === "string" ? value : "";
};

/** Distinct other donors whose unpaid order came from a browser identical to this one. */
export function countLookalikes(order: Order & { attribution: unknown }, sameAmount: Neighbour[]): number {
  const agent = userAgentOf(order.attribution);
  return new Set(sameAmount
    .filter((row) => !row.paidAt && row.donorId !== order.donorId && userAgentOf(row.attribution) === agent)
    .map((row) => row.donorId)).size;
}
