"use client";

import dynamic from "next/dynamic";
import { DeferUntilIdle } from "@/components/DeferUntilIdle";

/**
 * `next/dynamic` only code-splits when it is called from a Client Component
 * (a bare `dynamic()` written in a Server Component, as `app/[locale]/layout.tsx`
 * is, does not  Next.js already treats any "use client" import there as its own
 * module, so wrapping it in `dynamic()` there changes nothing; flagged by the
 * automated reviewer on PR #431). This wrapper is the Client Component boundary
 * dynamic() needs, plus `DeferUntilIdle` so the concierge's ~1,000 lines of JS
 * are fetched and hydrated after the page's first paint/idle rather than
 * competing with it (Clarity: INP ~780-910ms sitewide, 2026-12-19 audit).
 */
const ConciergeLauncher = dynamic(() => import("./ConciergeLauncher"), { ssr: false });

export default function LazyConciergeLauncher() {
  return (
    <DeferUntilIdle>
      <ConciergeLauncher />
    </DeferUntilIdle>
  );
}
