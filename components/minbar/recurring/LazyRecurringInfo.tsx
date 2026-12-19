"use client";

import dynamic from "next/dynamic";
import { DeferUntilIdle } from "@/components/DeferUntilIdle";

/** See LazyConciergeLauncher for why dynamic() needs this Client Component
 * boundary. No wakeEvents: these sections are purely informational, nothing
 * else on the page opens or scrolls to them programmatically. */
const RecurringInfo = dynamic(() => import("./RecurringInfo"));

export default function LazyRecurringInfo() {
  return (
    <DeferUntilIdle>
      <RecurringInfo />
    </DeferUntilIdle>
  );
}
