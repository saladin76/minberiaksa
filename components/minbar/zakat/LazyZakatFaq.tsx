"use client";

import dynamic from "next/dynamic";

/**
 * Client Component boundary so `next/dynamic` actually code-splits this
 * section's JS (see LazyConciergeLauncher). `ssr: true` (the default) is
 * kept deliberately: the FAQ is real, indexable content, not a widget  an
 * earlier version of this file wrapped it in `DeferUntilIdle`, which hid it
 * from the server-rendered HTML entirely (flagged by the automated reviewer
 * on PR #431: bad for SEO, and it caused a layout shift when the section
 * popped in post-hydration). This way only the client JS is split out; the
 * markup renders on the server exactly as before.
 */
const ZakatFaq = dynamic(() => import("./ZakatFaq"));

export default function LazyZakatFaq() {
  return <ZakatFaq />;
}
