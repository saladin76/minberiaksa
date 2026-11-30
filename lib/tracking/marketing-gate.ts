/**
 * When the public site's marketing scripts (GTM and its tags, the Meta, TikTok
 * and GA pixels, Clarity) may load: on the visitor's first real interaction —
 * except for a visit that landed from an ad click (gclid, fbclid, ttclid…),
 * which keeps the earlier rule (a few seconds after `load`, or the first
 * interaction). The Google Ads conversion fires from the browser on the success
 * page and is attributed through the `_gcl_aw` cookie, which gtag only writes
 * while the click ID is still in the address bar; an ad visitor whose first tap
 * navigates elsewhere must not lose it.
 *
 * Organic visits get no timer fallback. A timer that opened a few seconds after
 * `load` still landed inside every PageSpeed run and inside the first seconds of
 * a real phone visit: ~700 KB of third-party script (gtag plus every Google
 * destination linked to it, Meta, TikTok, Clarity) competing with the page.
 * Donations are not lost to this: purchase/Donate conversions are sent from the
 * server (GA4 Measurement Protocol, Meta CAPI, TikTok Events API) and click IDs
 * are captured on arrival, so only page views of visitors who never touch the
 * page go uncounted. The owner chose that trade on 2026-11-30.
 *
 * The scripts start after the interaction's own task, never inside it, so the
 * tap that opens the gate is not slowed (INP).
 *
 * Conversion pages bypass this: their loaders fire at once (see callers).
 */

const INTERACTIONS = ["pointerdown", "keydown", "touchstart", "wheel"] as const;

/** Ad-click landings keep the earlier after-load rule so gtag sees the click ID. */
export const AD_CLICK_FALLBACK_DELAY_MS = 4000;
const AD_CLICK_KEYS = /[?&](gclid|gbraid|wbraid|dclid|fbclid|ttclid|msclkid|twclid)=/i;

export function landedFromAdClick(search: string): boolean {
  return AD_CLICK_KEYS.test(search);
}

let opened = false;
let started = false;
const waiting: Array<() => void> = [];

function flush() {
  for (const cb of waiting.splice(0)) {
    try {
      cb();
    } catch (e) {
      console.error("marketing-gate callback:", e);
    }
  }
}

function open() {
  if (opened) return;
  opened = true;
  for (const event of INTERACTIONS) window.removeEventListener(event, onInteraction, true);
  // Let the browser paint the interaction's result first.
  const later = () => {
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(flush, { timeout: 1500 });
    else flush();
  };
  window.setTimeout(later, 0);
}

function onInteraction(event: Event) {
  // A synthetic event dispatched by script is not a visitor.
  if (event.isTrusted) open();
}

function start() {
  if (started) return;
  started = true;
  for (const event of INTERACTIONS) window.addEventListener(event, onInteraction, { capture: true, passive: true });
  if (!landedFromAdClick(window.location?.search ?? "")) return;
  const afterLoad = () => {
    window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(open, { timeout: 2000 });
      else open();
    }, AD_CLICK_FALLBACK_DELAY_MS);
  };
  if (document.readyState === "complete") afterLoad();
  else window.addEventListener("load", afterLoad, { once: true });
}

/** Runs `cb` once the gate opens (soon after, if it already has). Browser only. */
export function whenMarketingAllowed(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  if (opened) {
    cb();
    return () => {};
  }
  waiting.push(cb);
  start();
  return () => {
    const i = waiting.indexOf(cb);
    if (i >= 0) waiting.splice(i, 1);
  };
}
