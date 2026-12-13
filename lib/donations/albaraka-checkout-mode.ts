export type AlbarakaCheckoutMode = "2D" | "3D";

/**
 * Missing mode retains compatibility with older checkout clients.
 *
 * 2026-12-13: one-time donations now default to 3D Secure (owner decision)
 * an explicit "2D" request from the client is still honoured as an opt-out.
 * Recurring plans are unchanged and always resolve to "2D" regardless of
 * what the client sends, until the new recurring/Albaraka setup is tested.
 */
export function albarakaCheckoutMode(requested: unknown, recurring: boolean, _mixedBasket = false): AlbarakaCheckoutMode {
  if (requested !== undefined && requested !== null && requested !== "2D" && requested !== "3D") throw new Error("INVALID_PAYMENT_MODE");
  // Retained for older callers; a mixed basket follows the same recurring policy.
  void _mixedBasket;
  return recurring ? "2D" : requested === "2D" ? "2D" : "3D";
}

/** Server-written checkout split; never trust a client security-mode downgrade. */
export function isMixedRecurringCheckout(attribution: unknown): boolean {
  if (!attribution || typeof attribution !== "object" || Array.isArray(attribution)) return false;
  const value = attribution as Record<string, unknown>;
  return typeof value.one_time_principal === "number" && value.one_time_principal > 0
    && typeof value.recurring_principal === "number" && value.recurring_principal > 0;
}
