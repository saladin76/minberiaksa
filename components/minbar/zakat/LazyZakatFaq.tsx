"use client";

import dynamic from "next/dynamic";
import { DeferUntilIdle } from "@/components/DeferUntilIdle";

/** See LazyConciergeLauncher for why dynamic() needs this Client Component
 * boundary. No wakeEvents: nothing else on the page opens the FAQ. */
const ZakatFaq = dynamic(() => import("./ZakatFaq"));

export default function LazyZakatFaq() {
  return (
    <DeferUntilIdle>
      <ZakatFaq />
    </DeferUntilIdle>
  );
}
