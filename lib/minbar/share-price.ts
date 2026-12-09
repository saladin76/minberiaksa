import type { MinbarProjectShares } from "./projects";

/** A quick-pick amount: what the basket stores (USD) and what the donor reads. */
export interface PriceChip {
  usd: number;
  label: string;
  /** The admin's figure in the visitor's currency, when that is what this is. */
  local?: number;
}

/**
 * The price of one share for this visitor: the admin's price in their
 * currency when there is one, else the USD price converted.
 */
export function sharePriceFor(
  shares: MinbarProjectShares | null,
  code: string,
  rate: number | null,
  format: (usd: number, options?: Intl.NumberFormatOptions) => string,
  formatLocal: (value: number) => string
): PriceChip | null {
  if (!shares) return null;
  const override = shares.priceByCurrency?.[code];
  if (override && override > 0 && rate && rate > 0) return { usd: override / rate, label: formatLocal(override), local: override };
  /* A converted price is rarely whole (15 USD is 13.81 EUR). Rounding the label to "14" while the
     total beside it says 13.81 reads as a wrong sum, so a non-whole price shows its cents. */
  const converted = rate && rate > 0 ? shares.priceUSD * rate : shares.priceUSD;
  const whole = Math.abs(converted - Math.round(converted)) < 0.005;
  return { usd: shares.priceUSD, label: format(shares.priceUSD, whole ? undefined : { minimumFractionDigits: 2, maximumFractionDigits: 2 }) };
}
