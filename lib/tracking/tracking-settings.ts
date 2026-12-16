import { googleAdsTargets, type GoogleAdsTarget } from "./google-ads-targets";
import { configuredGoogleTagManager } from "./google-script-policy";
import { resolveClarityConnection } from "./clarity-config";
import { prisma } from "@/lib/prisma";
import { publicExtraPixels, readStoredExtraPixels, type PublicExtraPixel } from "./extra-pixels";

export const TRACKING_SETTINGS_COLLECTION = "TrackingSettings";

export type RawTrackingSettings = Record<string, unknown>;

export type PublicTrackingConfig = {
  clarityProjectId: string | null;
  clarityEnabled: boolean;
  googleTagManagerId: string | null;
  googleTagManagerEnabled: boolean;
  googleAdsTargets?: GoogleAdsTarget[];
  facebookPixelId: string | null;
  gaMeasurementId: string | null;
  googleAdsConversionId: string | null;
  googleAdsConversionLabel: string | null;
  tiktokPixelId: string | null;
  xPixelId: string | null;
  /** Additional named pixels added in the dashboard (ids only; enabled ones). */
  extraPixels: PublicExtraPixel[];
};

export type MetaCapiCredentials = {
  pixelId: string;
  accessToken: string;
};

export type Ga4ServerCredentials = {
  measurementId: string | null;
  apiSecret: string | null;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function trackingString(row: RawTrackingSettings | null, key: string): string | null {
  const value = row?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function trackingBoolean(row: RawTrackingSettings | null, key: string): boolean {
  const value = row?.[key];
  return value === true;
}

export async function getRawTrackingSettings(): Promise<RawTrackingSettings | null> {
  const result = await prisma.$runCommandRaw({
    find: TRACKING_SETTINGS_COLLECTION,
    limit: 1,
    sort: { createdAt: 1 },
  });
  const batch = isRecord(result) && isRecord(result.cursor) && Array.isArray(result.cursor.firstBatch)
    ? result.cursor.firstBatch
    : [];
  return (batch[0] as RawTrackingSettings | undefined) ?? null;
}

export async function getGoogleAdsTrackingTargets(row: RawTrackingSettings | null): Promise<GoogleAdsTarget[]> {
  const accounts = await prisma.marketingPlatformConnection.findMany({ where: { platform: "GOOGLE_ADS" }, select: { enabled: true, conversionId: true, conversionLabel: true, configChecklist: true } });
  const legacy = googleAdsTargets({ googleAdsConversionId: trackingString(row, "googleAdsConversionId"), googleAdsConversionLabel: trackingString(row, "googleAdsConversionLabel") });
  const managed = accounts.flatMap(account => googleAdsTargets({ googleAdsConversionId: account.conversionId, googleAdsConversionLabel: account.conversionLabel }));
  const targets = googleAdsTargets({ googleAdsTargets: [
    ...legacy.filter(target => !managed.some(item => item.conversionId === target.conversionId && item.conversionLabel === target.conversionLabel)),
    ...accounts.filter(account => account.enabled && isRecord(account.configChecklist) && account.configChecklist.googleAdsTrackingEnabled === true).flatMap(account => googleAdsTargets({ googleAdsConversionId: account.conversionId, googleAdsConversionLabel: account.conversionLabel })),
  ] });
  return targets;
}
export async function getPublicTrackingConfig(): Promise<PublicTrackingConfig> {
  const row = await getRawTrackingSettings();
  const targets = await getGoogleAdsTrackingTargets(row).catch(() => []);
  const containerId = configuredGoogleTagManager(row);
  return { googleAdsTargets: targets,
    ...resolveClarityConnection(row),
    googleTagManagerId: containerId,
    googleTagManagerEnabled: containerId !== null,
    facebookPixelId: trackingString(row, "facebookPixelId"),
    gaMeasurementId: trackingString(row, "gaMeasurementId"),
    googleAdsConversionId: trackingString(row, "googleAdsConversionId"),
    googleAdsConversionLabel: trackingString(row, "googleAdsConversionLabel"),
    tiktokPixelId: trackingString(row, "tiktokPixelId"),
    xPixelId: trackingString(row, "xPixelId"),
    extraPixels: publicExtraPixels(row?.extraPixels),
  };
}

export async function getMetaCapiCredentialsFromSettings(): Promise<MetaCapiCredentials | null> {
  const row = await getRawTrackingSettings().catch((error) => {
    console.error("[tracking-settings] failed to read Meta settings", error);
    return null;
  });
  const pixelId =
    trackingString(row, "facebookPixelId") ||
    trackingString(row, "metaPixelId") ||
    process.env.META_PIXEL_ID ||
    null;
  const accessToken =
    trackingString(row, "facebookAccessToken") ||
    trackingString(row, "metaAccessToken") ||
    process.env.META_ACCESS_TOKEN ||
    null;
  if (!pixelId || !accessToken) return null;
  return { pixelId, accessToken };
}

export type MetaExtraTarget = { pixelId: string; countryMode: "all" | "only" | "except"; countries: string[] };

/**
 * Enabled additional Meta pixels. The one Conversion API token saved for the
 * primary pixel is reused for each of them, so server events reach every
 * dataset the token can write to (a System User token with access to all).
 */
export async function getMetaExtraTargets(): Promise<MetaExtraTarget[]> {
  const row = await getRawTrackingSettings().catch(() => null);
  return readStoredExtraPixels(row?.extraPixels)
    .filter((p) => p.platform === "meta" && p.enabled)
    .map((p) => ({ pixelId: p.pixelId, countryMode: p.countryMode, countries: p.countries }));
}

export async function getGa4ServerCredentialsFromSettings(): Promise<Ga4ServerCredentials> {
  const row = await getRawTrackingSettings().catch((error) => {
    console.error("[tracking-settings] failed to read GA4 settings", error);
    return null;
  });
  return {
    measurementId: trackingString(row, "gaMeasurementId") || process.env.GA4_MEASUREMENT_ID || null,
    apiSecret: trackingString(row, "gaApiSecret") || process.env.GA4_API_SECRET || null,
  };
}
