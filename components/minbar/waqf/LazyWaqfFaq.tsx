"use client";

import dynamic from "next/dynamic";
import { DeferUntilIdle } from "@/components/DeferUntilIdle";

/** See LazyConciergeLauncher for why dynamic() needs this Client Component
 * boundary. No wakeEvents here: nothing else on the page opens the FAQ, so
 * there's no "tap landed before it mounted" race to guard against  unlike
 * the concierge. */
const WaqfFaq = dynamic(() => import("./WaqfFaq"));

export default function LazyWaqfFaq() {
  return (
    <DeferUntilIdle>
      <WaqfFaq />
    </DeferUntilIdle>
  );
}
