"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import type { RamadanHomeSection as RamadanHomeSectionType } from "./RamadanHome";

/**
 * The Client Component boundary `next/dynamic` needs to actually code-split
 * (calling it directly in `app/[locale]/page.tsx`, a Server Component, does
 * not  flagged by the automated reviewer on PR #431). `ssr: true` (the
 * default) is kept: the section's HTML still renders on the server exactly as
 * before, so there is no layout shift  only its client JS now arrives as its
 * own chunk instead of the shell/home bundle every visitor has to parse,
 * whether or not Ramadan is switched on for them (Clarity: INP ~780-910ms
 * sitewide, 2026-12-19 audit).
 */
const RamadanHomeSection = dynamic(() =>
  import("./RamadanHome").then((m) => m.RamadanHomeSection)
) as typeof RamadanHomeSectionType;

export default function LazyRamadanHomeSection(props: ComponentProps<typeof RamadanHomeSectionType>) {
  return <RamadanHomeSection {...props} />;
}
