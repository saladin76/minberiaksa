import test from "node:test";
import assert from "node:assert/strict";
import { niceLocalAmount } from "../../lib/minbar/nice-amount";

test("converted suggestions become amounts a person would pick", () => {
  // $30/$60/$90/$120 at ~42.36 TRY: the figures the basket showed on 2026-11-30.
  assert.deepEqual([1271, 2542, 3813, 5084].map(niceLocalAmount), [1250, 2550, 3800, 5100]);
  assert.equal(niceLocalAmount(13.7), 14);
  assert.equal(niceLocalAmount(47), 47);
  assert.equal(niceLocalAmount(163), 165);
  assert.equal(niceLocalAmount(276), 280);
  assert.equal(niceLocalAmount(46210), 46000);
  assert.equal(niceLocalAmount(1234567), 1235000);
});

test("rounding stays within 3% of the converted value above 20", () => {
  for (let v = 20; v < 200000; v = Math.ceil(v * 1.07)) {
    const n = niceLocalAmount(v);
    assert.ok(Math.abs(n - v) / v <= 0.03, `${v} -> ${n}`);
  }
});

test("nothing below one, and never zero for a positive amount", () => {
  assert.equal(niceLocalAmount(0), 0);
  assert.equal(niceLocalAmount(-5), 0);
  assert.equal(niceLocalAmount(Number.NaN), 0);
  assert.equal(niceLocalAmount(0.4), 1);
});
