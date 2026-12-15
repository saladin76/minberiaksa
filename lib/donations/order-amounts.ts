/**
 * Checks the money a client sends with a one-time donation before any total is computed.
 *
 * The server adds the line amounts and `teamSupport` itself, so anything that is not a finite
 * number would otherwise flow into the charge: a negative `teamSupport` lowers what the bank
 * charges while the campaign is still credited the full line amounts, a string line concatenates
 * instead of adding, and NaN becomes a zero-dollar order. The cart route (`/api/cart/payment`)
 * already applies the same rule; this is the one the older `/api/donations` route shares.
 */
export type OrderAmountInput = {
  items?: unknown;
  categoryItems?: unknown;
  teamSupport?: unknown;
};

const isPositiveAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

function linesError(lines: unknown, label: string): string | null {
  if (lines == null) return null;
  if (!Array.isArray(lines)) return `${label} must be a list`;
  for (const line of lines) {
    if (!line || typeof line !== "object" || !isPositiveAmount((line as { amount?: unknown }).amount)) {
      return "Every line needs a positive amount";
    }
  }
  return null;
}

/** An error message for the client, or null when every amount is usable. */
export function validateOrderAmounts(input: OrderAmountInput): string | null {
  const lineProblem = linesError(input.items, "items") ?? linesError(input.categoryItems, "categoryItems");
  if (lineProblem) return lineProblem;
  const { teamSupport } = input;
  if (teamSupport != null && !(typeof teamSupport === "number" && Number.isFinite(teamSupport) && teamSupport >= 0)) {
    return "teamSupport must be zero or a positive number";
  }
  return null;
}
