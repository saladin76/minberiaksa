/**
 * A suggested amount converted from dollars lands on figures like 1,271 ₺ or
 * 2,542 ₺: correct, but they read as a machine's output. Rounding to a step
 * that grows with the size of the amount keeps the suggestion within a few
 * percent of the dollar value while giving the donor a figure a person would
 * pick (1,250 · 2,550 · 3,800 · 5,100).
 *
 * Only for suggestions. A typed amount, a share price or a total is never
 * rounded.
 */
export function niceLocalAmount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const step = value < 100 ? 1 : value < 200 ? 5 : value < 1000 ? 10 : value < 5000 ? 50 : value < 20000 ? 100 : value < 200000 ? 500 : 1000;
  return Math.max(step, Math.round(value / step) * step);
}
