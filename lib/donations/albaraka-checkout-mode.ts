export type AlbarakaCheckoutMode = "2D" | "3D";

/**
 * Missing mode retains compatibility with older checkout clients.
 *
 * 2026-12-13: one-time donations default to 3D Secure (owner decision) an
 * explicit "2D" request from the client is still honoured as an opt-out.
 *
 * 2026-12-24 (owner decision, replacing "recurring is always 2D"): the FIRST
 * payment of every recurring plan goes through 3D Secure, for guests and
 * signed-in donors alike, whatever the client asks for. A card-testing bot had
 * found that a recurring first charge was the one card payment that always
 * reached the bank with no authentication. Later instalments never pass through
 * here: the scheduler (`albaraka-recurring.ts`) charges them in 2D as before.
 *
 * 2026-12-25 (owner decision): "3D" here is the starting point for a plan, not
 * the last word. `/api/albaraka/3d/initiate` lowers it to 2D for a donor whose
 * every risk signal is clean (`lib/site-security/payment-risk-policy.ts`).
 *
 * 2026-12-14: the one-time default itself ("3D" above) is now an admin
 * setting (GlobalSettings.albarakaDefaultVerificationMode, dashboard →
 * General → Payment gateways), passed in as `defaultMode` by the caller.
 * It only changes the *fallback* used when the client sends no mode at all;
 * an explicit client request ("2D" or "3D") is still honoured exactly as
 * before, and recurring plans are never affected by this setting.
 */
export function albarakaCheckoutMode(requested: unknown, recurring: boolean, _mixedBasket = false, defaultMode: AlbarakaCheckoutMode = "3D"): AlbarakaCheckoutMode {
  if (requested !== undefined && requested !== null && requested !== "2D" && requested !== "3D") throw new Error("INVALID_PAYMENT_MODE");
  // Retained for older callers; a mixed basket follows the same recurring policy.
  void _mixedBasket;
  if (recurring) return "3D";
  if (requested === "2D" || requested === "3D") return requested;
  return defaultMode;
}

/** Server-written checkout split; never trust a client security-mode downgrade. */
export function isMixedRecurringCheckout(attribution: unknown): boolean {
  if (!attribution || typeof attribution !== "object" || Array.isArray(attribution)) return false;
  const value = attribution as Record<string, unknown>;
  return typeof value.one_time_principal === "number" && value.one_time_principal > 0
    && typeof value.recurring_principal === "number" && value.recurring_principal > 0;
}
