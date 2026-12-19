"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";

/**
 * Cloudflare Turnstile (Managed mode), used only to keep the card-testing bot
 * (see app/api/cart/payment/route.ts) off the guest checkout. Renders nothing
 * visible for most visitors — Cloudflare only shows a challenge to traffic it
 * thinks is risky.
 *
 * What a missing token means, precisely — an earlier version of this comment
 * overstated it and the automated review on PR #432 was right to flag that.
 * The server fails open on *its own* and Cloudflare's failures (an outage, an
 * unparsable answer, a misconfigured secret: lib/site-security/turnstile.ts),
 * and while `TURNSTILE_SECRET_KEY` is unset it checks nothing at all. But once
 * that key is set, a guest card order carrying *no* token is refused — it has
 * to be, or a bot would simply omit the field. So if this widget can't produce
 * a token (no site key in the client build, the script blocked by an ad
 * blocker, an `error-callback`, an expired token), that donor's card order is
 * refused with `TURNSTILE_FAILED`. The three checkouts translate that code into
 * the `validation.turnstileFailed` message and keep the donor on the page with
 * a fresh token, rather than dropping them on a failure page with no
 * explanation.
 */

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: Record<string, unknown>) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js";
let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  /* On failure the cached promise is cleared, so the next mount loads the script
     again. Keeping a rejected promise here would mean one transient blip locked
     every later attempt on the page out of getting a token — and with the key
     set, no token is a refused donation. */
  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("turnstile script failed")));
      return;
    }
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("turnstile script failed"));
    document.head.appendChild(script);
  }).catch((error) => {
    scriptPromise = null;
    throw error;
  });
  return scriptPromise;
}

/**
 * A Turnstile token may be redeemed exactly once: Cloudflare answers a second
 * verification of the same token with `timeout-or-duplicate`. So every checkout
 * that submits and comes back (a changed payment route, a declined card, any
 * server-side rejection) has to ask the widget for a fresh one before retrying —
 * that is what `reset()` is for. Callers do it after each submit attempt.
 */
export type TurnstileHandle = { reset: () => void };

export const TurnstileWidget = forwardRef<TurnstileHandle, { onToken: (token: string | null) => void }>(function TurnstileWidget({ onToken }, ref) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | undefined>(undefined);
  const [siteKey] = useState(() => process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "");

  useImperativeHandle(ref, () => ({
    reset: () => {
      onToken(null);
      if (widgetIdRef.current && window.turnstile) {
        try { window.turnstile.reset(widgetIdRef.current); } catch { /* widget already gone */ }
      }
    },
  }));

  useEffect(() => {
    if (!siteKey || !containerRef.current) return;
    let cancelled = false;
    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          size: "flexible",
          callback: (token: string) => onToken(token),
          "expired-callback": () => onToken(null),
          // Clears the token: the order is then refused with TURNSTILE_FAILED and
          // the checkout shows the donor what happened (see the note above).
          "error-callback": () => onToken(null),
        });
      })
      .catch(() => onToken(null));
    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) window.turnstile.remove(widgetIdRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey]);

  if (!siteKey) return null;
  return <div ref={containerRef} className="flex justify-center" />;
});
