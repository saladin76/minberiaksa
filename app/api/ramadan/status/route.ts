import { NextResponse } from "next/server";
import { readRamadanSettings } from "@/lib/minbar/ramadan-settings-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Whether the public Ramadan scheduling page is open to ordinary donors right now (everyone
 * but admins gets a 404 on it while the service is switched off  app/[locale]/ramadan-schedule/
 * page.tsx). No admin-only settings leak here: just the one flag a client page needs before it
 * links a non-admin donor there (review, 2026-12-14: the profile page's Ramadan invite card was
 * linking there unconditionally, so a donor with no plan could land on a 404 while the service was
 * off).
 */
export async function GET() {
  const { settings } = await readRamadanSettings();
  return NextResponse.json({ enabled: settings.enabled }, { headers: { "Cache-Control": "no-store, private" } });
}
