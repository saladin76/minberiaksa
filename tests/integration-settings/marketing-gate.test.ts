import test from "node:test";
import assert from "node:assert/strict";
import { landedFromAdClick, whenMarketingAllowed } from "../../lib/tracking/marketing-gate";

type Listener = (event: { isTrusted: boolean }) => void;

const listeners = new Map<string, Set<Listener>>();
const timers: Array<() => void> = [];
(globalThis as unknown as { window: unknown }).window = {
  addEventListener: (type: string, fn: Listener) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(fn); },
  removeEventListener: (type: string, fn: Listener) => { listeners.get(type)?.delete(fn); },
  setTimeout: (fn: () => void) => { timers.push(fn); return timers.length; },
  requestIdleCallback: (fn: () => void) => { timers.push(fn); return timers.length; },
};
const fire = (type: string, isTrusted = true) => { for (const fn of [...(listeners.get(type) ?? [])]) fn({ isTrusted }); };
const runTimers = () => { while (timers.length) timers.shift()!(); };
const count = (type: string) => listeners.get(type)?.size ?? 0;

// The gate keeps module-level state, so one visit is walked through in order.
test("marketing scripts wait for a real interaction and never run inside it", () => {
  let ran = 0;
  whenMarketingAllowed(() => { ran++; });
  const cancel = whenMarketingAllowed(() => { ran += 100; });
  cancel();
  whenMarketingAllowed(() => { ran++; });

  runTimers();
  assert.equal(ran, 0, "no timer opens the gate, however long the visitor stays");
  assert.equal(count("pointerdown"), 1);

  fire("pointerdown", false);
  runTimers();
  assert.equal(ran, 0, "a synthetic event is not a visitor");

  fire("touchstart");
  assert.equal(ran, 0, "nothing runs inside the tap itself");
  runTimers();
  assert.equal(ran, 2, "each waiting loader runs once; the cancelled one never");
  assert.equal(count("touchstart"), 0, "listeners are removed");

  fire("keydown");
  runTimers();
  assert.equal(ran, 2);
  whenMarketingAllowed(() => { ran++; });
  assert.equal(ran, 3, "a loader mounted after opening runs at once");
});

test("ad-click landings are recognised so their gtag sees the click ID", () => {
  for (const q of ["?gclid=abc", "?utm_source=x&gbraid=1", "?wbraid=1", "?fbclid=IwAR", "?ttclid=E", "?a=1&msclkid=2"]) assert.equal(landedFromAdClick(q), true, q);
  for (const q of ["", "?utm_source=newsletter", "?ref=abc", "?q=gclid"]) assert.equal(landedFromAdClick(q), false, q);
});
