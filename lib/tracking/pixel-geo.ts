"use client";

import { hasCountryRules, isCountryCode, scopeExtraPixelsToCountry } from "./extra-pixels";

/* The visitor's country, for pixels limited to some markets. It is only asked for when at least
   one extra pixel has a country rule, so sites without rules pay nothing. The answer comes from
   our own `/api/geo/client` (CDN header, else several IP databases), never a third party, and is
   kept for the tab so every conversion on the success page reuses it. */

const CACHE_KEY = "pixel_geo_country";
const TIMEOUT_MS = 2500;
let inflight: Promise<string | null> | null = null;

export function visitorCountry(): Promise<string | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  try {
    const cached = window.sessionStorage.getItem(CACHE_KEY);
    if (cached && isCountryCode(cached)) return Promise.resolve(cached);
  } catch { /* storage blocked: ask again */ }
  inflight ??= (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch("/api/geo/client", { credentials: "omit", signal: controller.signal });
      const data = (await response.json()) as { ok?: boolean; country_code?: unknown };
      const code = typeof data.country_code === "string" ? data.country_code.trim().toUpperCase() : "";
      if (data.ok && isCountryCode(code)) {
        try { window.sessionStorage.setItem(CACHE_KEY, code); } catch { /* ignore */ }
        return code;
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      inflight = null;
    }
  })();
  return inflight;
}

/** The public config with its extra pixels reduced to the ones that apply to this visitor. */
export async function scopeTrackingConfigToVisitor<T extends { extraPixels?: unknown }>(config: T): Promise<T> {
  const extras = Array.isArray(config.extraPixels) ? config.extraPixels : [];
  if (!hasCountryRules(extras)) return config;
  const country = await visitorCountry();
  return { ...config, extraPixels: scopeExtraPixelsToCountry(extras as Array<{ countryMode?: unknown; countries?: unknown }>, country) };
}
