/**
 * Additional browser pixels, on top of the one pixel per platform kept in the
 * single-pixel settings fields (`facebookPixelId`, `tiktokPixelId`, `xPixelId`).
 *
 * Marketing runs several ad accounts against the one site, so the dashboard
 * lets the team add any number of Meta / TikTok / X pixels, each with a name so
 * nobody has to remember which id belongs to what. This module is pure (no
 * server or browser imports) so the dashboard, the admin API, the public config
 * and the browser loader all share one definition of "a valid pixel".
 *
 * Scope: these fire in the visitor's browser only. Server-side conversion APIs
 * (Meta CAPI, TikTok Events API) stay on the primary pixel, which is the only
 * one that has an access token.
 */

export const EXTRA_PIXEL_PLATFORMS = ["meta", "tiktok", "x"] as const;
export type ExtraPixelPlatform = (typeof EXTRA_PIXEL_PLATFORMS)[number];

export type ExtraPixel = {
  /** Stable key for the dashboard list; not a pixel id. */
  id: string;
  platform: ExtraPixelPlatform;
  pixelId: string;
  /** What the pixel is for ("Ramadan campaign – Gulf"), shown beside it. */
  name: string;
  enabled: boolean;
};

/** What the public site needs: ids only, never the internal names. */
export type PublicExtraPixel = { platform: ExtraPixelPlatform; pixelId: string };

/* A sanity bound on the stored list, not a product limit: it keeps one settings
   document and every page's config response from growing without end. */
export const MAX_EXTRA_PIXELS = 500;
export const MAX_EXTRA_PIXEL_NAME_LENGTH = 80;

const PIXEL_ID_PATTERNS: Record<ExtraPixelPlatform, RegExp> = {
  meta: /^\d{5,20}$/,
  tiktok: /^[A-Za-z0-9]{8,32}$/,
  x: /^[A-Za-z0-9]{3,16}$/,
};

export const EXTRA_PIXEL_PLATFORM_LABELS: Record<ExtraPixelPlatform, string> = {
  meta: "Meta (Facebook)",
  tiktok: "TikTok",
  x: "X (Twitter)",
};

export function isExtraPixelPlatform(value: unknown): value is ExtraPixelPlatform {
  return typeof value === "string" && (EXTRA_PIXEL_PLATFORMS as readonly string[]).includes(value);
}

export function isValidPixelId(platform: ExtraPixelPlatform, value: string): boolean {
  return PIXEL_ID_PATTERNS[platform].test(value);
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function cleanKey(value: unknown, fallback: string): string {
  const key = typeof value === "string" ? value.trim() : "";
  return /^[A-Za-z0-9_-]{1,40}$/.test(key) ? key : fallback;
}

export type ExtraPixelsResult =
  | { ok: true; pixels: ExtraPixel[] }
  | { ok: false; error: "INVALID_EXTRA_PIXELS" | "TOO_MANY_EXTRA_PIXELS" | "INVALID_EXTRA_PIXEL" | "EXTRA_PIXEL_NAME_REQUIRED" | "DUPLICATE_EXTRA_PIXEL"; index?: number };

/**
 * Validates a list sent by the dashboard. Strict: a bad row rejects the whole
 * save (with the row index) instead of silently dropping a pixel the team
 * believes is live.
 */
export function parseExtraPixelsInput(input: unknown): ExtraPixelsResult {
  if (!Array.isArray(input)) return { ok: false, error: "INVALID_EXTRA_PIXELS" };
  if (input.length > MAX_EXTRA_PIXELS) return { ok: false, error: "TOO_MANY_EXTRA_PIXELS" };
  const pixels: ExtraPixel[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < input.length; index += 1) {
    const row = input[index];
    if (typeof row !== "object" || row === null || Array.isArray(row)) return { ok: false, error: "INVALID_EXTRA_PIXEL", index };
    const record = row as Record<string, unknown>;
    if (!isExtraPixelPlatform(record.platform)) return { ok: false, error: "INVALID_EXTRA_PIXEL", index };
    const platform = record.platform;
    const pixelId = cleanText(record.pixelId);
    if (!isValidPixelId(platform, pixelId)) return { ok: false, error: "INVALID_EXTRA_PIXEL", index };
    const name = cleanText(record.name).slice(0, MAX_EXTRA_PIXEL_NAME_LENGTH);
    if (!name) return { ok: false, error: "EXTRA_PIXEL_NAME_REQUIRED", index };
    const dedupeKey = `${platform}:${pixelId.toLowerCase()}`;
    if (seen.has(dedupeKey)) return { ok: false, error: "DUPLICATE_EXTRA_PIXEL", index };
    seen.add(dedupeKey);
    pixels.push({
      id: cleanKey(record.id, `px${index}_${pixelId.slice(-6)}`),
      platform,
      pixelId,
      name,
      enabled: record.enabled !== false,
    });
  }
  return { ok: true, pixels };
}

/** Reads the stored list leniently: anything malformed is skipped, never thrown. */
export function readStoredExtraPixels(value: unknown): ExtraPixel[] {
  if (!Array.isArray(value)) return [];
  const pixels: ExtraPixel[] = [];
  const seen = new Set<string>();
  for (const row of value.slice(0, MAX_EXTRA_PIXELS)) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) continue;
    const record = row as Record<string, unknown>;
    if (!isExtraPixelPlatform(record.platform)) continue;
    const pixelId = cleanText(record.pixelId);
    if (!isValidPixelId(record.platform, pixelId)) continue;
    const key = `${record.platform}:${pixelId.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pixels.push({
      id: cleanKey(record.id, `px${pixels.length}_${pixelId.slice(-6)}`),
      platform: record.platform,
      pixelId,
      name: cleanText(record.name).slice(0, MAX_EXTRA_PIXEL_NAME_LENGTH) || pixelId,
      enabled: record.enabled !== false,
    });
  }
  return pixels;
}

/** The ids the public site may load: enabled pixels only, no names. */
export function publicExtraPixels(stored: unknown): PublicExtraPixel[] {
  return readStoredExtraPixels(stored)
    .filter((pixel) => pixel.enabled)
    .map(({ platform, pixelId }) => ({ platform, pixelId }));
}

export type ResolvedPixelIds = { meta: string[]; tiktok: string[]; x: string[] };

/**
 * Every pixel id to load per platform: the primary first, then the extras,
 * without repeats (an extra equal to the primary must not initialise twice).
 */
export function resolvePixelIds(config: {
  facebookPixelId?: string | null;
  tiktokPixelId?: string | null;
  xPixelId?: string | null;
  extraPixels?: unknown;
} | null | undefined): ResolvedPixelIds {
  const out: ResolvedPixelIds = { meta: [], tiktok: [], x: [] };
  const add = (list: string[], value: unknown) => {
    const id = typeof value === "string" ? value.trim() : "";
    if (id && !list.some((existing) => existing.toLowerCase() === id.toLowerCase())) list.push(id);
  };
  add(out.meta, config?.facebookPixelId);
  add(out.tiktok, config?.tiktokPixelId);
  add(out.x, config?.xPixelId);
  const extras = Array.isArray(config?.extraPixels) ? config.extraPixels : [];
  for (const row of extras) {
    if (typeof row !== "object" || row === null) continue;
    const { platform, pixelId } = row as Record<string, unknown>;
    if (!isExtraPixelPlatform(platform) || typeof pixelId !== "string" || !isValidPixelId(platform, pixelId.trim())) continue;
    add(platform === "meta" ? out.meta : platform === "tiktok" ? out.tiktok : out.x, pixelId);
  }
  return out;
}
