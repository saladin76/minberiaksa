import test from "node:test";
import assert from "node:assert/strict";
import { calculateZakat } from "../../lib/minbar/zakat-calculation";

test("22-karat gold counts at 22/24 of the 24-karat gram price", () => {
  const totals = calculateZakat({ gold22: "24" }, "100", "1", "gold");
  assert.equal(totals.metals, 2200);
});

test("the nisab is 85 g of 24-karat gold, and the karat equivalents stated on the page match it", () => {
  const rate = 100;
  const { nisab } = calculateZakat({}, String(rate), "1", "gold");
  assert.equal(nisab, 8500);
  // 92.73 g of 22k, 97.14 g of 21k and 113.33 g of 18k (owner, 2026-11-30) each reach the nisab.
  for (const [karat, grams] of [["gold22", 92.73], ["gold21", 97.14], ["gold18", 113.33]] as const) {
    const metals = calculateZakat({ [karat]: String(grams) }, String(rate), "1", "gold").metals;
    assert.ok(Math.abs(metals - nisab) < 1, `${karat}: ${metals}`);
  }
});
