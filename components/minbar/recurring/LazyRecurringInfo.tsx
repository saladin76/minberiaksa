"use client";

import dynamic from "next/dynamic";

/**
 * Client Component boundary so `next/dynamic` actually code-splits this
 * section's JS (see LazyConciergeLauncher). `ssr: true` (the default) is
 * kept deliberately: these are real, indexable informational sections, not a
 * widget  an earlier version of this file wrapped them in `DeferUntilIdle`,
 * which hid them from the server-rendered HTML entirely (flagged by the
 * automated reviewer on PR #431: bad for SEO, and it caused a layout shift
 * when the sections popped in post-hydration). This way only the client JS
 * is split out; the markup renders on the server exactly as before.
 */
const RecurringInfo = dynamic(() => import("./RecurringInfo"));

export default function LazyRecurringInfo() {
  return <RecurringInfo />;
}
