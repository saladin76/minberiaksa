"use client";
// Drawn in the browser only: dates and country names come from the browser's own language data (ICU), which differs
// from the server's, so a server-drawn copy never matched and React reported #418 (found by the dashboard walk, 2026-11-21).
// One entry since the console landed: it imports its own panels, and every one of them shares that constraint.
import dynamic from "next/dynamic";
const Placeholder = () => <div className="h-96 animate-pulse rounded-xl bg-slate-100" />;
export const SecurityConsole = dynamic(() => import("./SecurityConsole"), { ssr: false, loading: Placeholder });
