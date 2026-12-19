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
 */
export function DeferUntilIdle({ children, timeout = 2000 }: { children: ReactNode; timeout?: number }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(() => setReady(true), { timeout });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(() => setReady(true), 0);
    return () => window.clearTimeout(id);
  }, [timeout]);
  return ready ? <>{children}</> : null;
}
