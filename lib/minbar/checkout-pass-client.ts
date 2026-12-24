"use client";

/**
 * Holds the checkout pass for the next order (lib/site-security/checkout-pass.ts).
 * Asked for when the guest form opens; each one is used once, so taking it
 * fetches the next. Without one the payment still works, through 3D Secure.
 */
let current: string | null = null;

export function prepareCheckoutPass(): void {
  if (current) return;
  void fetch("/api/checkout/pass", { method: "POST", cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((data: { pass?: unknown } | null) => { if (typeof data?.pass === "string") current = data.pass; })
    .catch(() => undefined);
}

export function takeCheckoutPass(): string | null {
  const pass = current;
  current = null;
  if (typeof window !== "undefined") prepareCheckoutPass();
  return pass;
}
