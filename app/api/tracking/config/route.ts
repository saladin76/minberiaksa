import { NextResponse } from "next/server";
import { getPublicTrackingConfig } from "@/lib/tracking/tracking-settings";

export const dynamic = "force-dynamic";

// GET /api/tracking/config  public browser config only. No access tokens or API secrets.
export async function GET() {
  try {
    const config = await getPublicTrackingConfig();
    return NextResponse.json(config, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (e) {
    console.error("Error fetching tracking config:", e);
    return NextResponse.json({
      // Database read failure must not silently re-enable a previously disabled recorder.
      clarityProjectId: null,
      clarityEnabled: false,
      googleTagManagerId: null,
      googleTagManagerEnabled: false,
      facebookPixelId: null,
      gaMeasurementId: null,
      googleAdsConversionId: null,
      googleAdsConversionLabel: null,
      tiktokPixelId: null,
      xPixelId: null,
      extraPixels: [],
    }, { status: 200, headers: { "Cache-Control": "no-store, max-age=0" } });
  }
}
