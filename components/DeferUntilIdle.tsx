"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * Mounts `children` only after the browser has painted the page and gone
 * idle  not before the visitor's first interaction, just after the critical
 * render, so this widget's own hydration JS does not compete with it.
 *
 * Unlike `lib/tracking/marketing-gate.ts` (which waits for a real tap, so a
 * tracking pixel never fires for a bounce), a widget mounted here should
 * still be usable soon after load with no visitor action required  so this
 * fires on idle/timeout instead of on interaction.
 *
 * `wakeEvents` mounts it early, synchronously, when one of those window
 * events fires before the idle timer does  for a widget some other control
 * can summon open (the concierge's "mia:concierge-open"), so that summons
 * mounts it immediately rather than waiting out the rest of the idle budget.
 */
export function DeferUntilIdle({
  children,
  timeout = 2000,
  wakeEvents = [],
}: {
  children: ReactNode;
  timeout?: number;
  wakeEvents?: string[];
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    const wake = () => setReady(true);
    for (const name of wakeEvents) window.addEventListener(name, wake);
    const id =
      typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(wake, { timeout })
        : window.setTimeout(wake, 0);
    return () => {
      for (const name of wakeEvents) window.removeEventListener(name, wake);
      if (typeof window.requestIdleCallback === "function") window.cancelIdleCallback(id as number);
      else window.clearTimeout(id as number);
    };
  }, [ready, timeout, wakeEvents]);
  return ready ? <>{children}</> : null;
}
