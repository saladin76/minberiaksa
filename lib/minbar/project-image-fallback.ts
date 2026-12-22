import { imageSrcSet, imageUrl } from "./image-url";

/** An editor may use one cover for each language, but the original campaign
 * cover must remain available if the translated image is unavailable. */
export function selectProjectImages(
  localizedCover: string | null | undefined,
  campaignImages: readonly (string | null | undefined)[] | null | undefined,
): { cover: string | null; images: string[]; coverFallbacks: string[] } {
  const base = uniqueImageUrls(campaignImages ?? []);
  const localized = uniqueImageUrls([localizedCover])[0] ?? "";
  const cover = localized || base[0] || null;
  // Preserve the existing gallery order without duplicating the original
  // cover as a visible slide when the editor supplied a localized cover.
  const images = uniqueImageUrls([cover, ...(localized ? base.slice(1) : base)]);
  // The original cover can still be tried if a localized cover returns 403/404.
  // Other pictures of this SAME project come next, never unrelated stock photos.
  const coverFallbacks = base.filter((url) => url !== cover);
  return { cover, images, coverFallbacks };
}

/**
 * Cloudinary tenants that no longer serve, so their URLs are never requested
 * from public cards, hero galleries or locale covers. The CMS values and the
 * rollback history stay untouched, so a tenant that comes back needs only its
 * name removed from this list.
 *
 * `idhqsozi` was disabled on or before 2026-12-22; every asset on it answers
 * `401 x-cld-error: cloud_name idhqsozi is disabled`, which is the account, not
 * the file. 42 of the 45 campaign image URLs stored today point at it.
 *
 * This list named `z9drzccl` until 2026-12-22, which was wrong in both
 * directions: that tenant answers normally (a missing asset gives a plain 404,
 * so the cloud itself is serving), it is where `/api/upload` puts new uploads,
 * and the three newest campaign photos live there. So every image an editor
 * added was being hidden from the site by this very filter while the dead
 * tenant's images were served and broke. Project galleries looked empty either
 * way, which is how it stayed hidden.
 *
 * To check a tenant before adding or removing it here:
 *   curl -sI https://res.cloudinary.com/<cloud>/image/upload/v1/probe.jpg
 * 404 "Resource not found" means the tenant serves; 401 "is disabled" means it
 * does not.
 */
const RETIRED_CLOUDINARY_CLOUDS = ["idhqsozi"];
const RETIRED_CLOUDINARY_IMAGE = new RegExp(
  `^https://res\\.cloudinary\\.com/(?:${RETIRED_CLOUDINARY_CLOUDS.join("|")})/`,
  "i",
);

/** A neutral, locally hosted brand placeholder, never unrelated photography. */
export const PUBLIC_CAMPAIGN_IMAGE_PLACEHOLDER = "/minbar/assets/logo-mark.png";

/** Public-facing images only. Database CMS values remain untouched so the
 * lost originals can be restored later. This is shared by legacy and modern
 * campaign cards, galleries, checkout thumbnails and share previews. */
export function publicCampaignImages(
  sources: readonly (string | null | undefined)[] | null | undefined,
): string[] {
  return uniqueImageUrls(sources ?? []);
}

export function publicCampaignImage(
  sources: readonly (string | null | undefined)[] | null | undefined,
): string {
  return publicCampaignImages(sources)[0] ?? PUBLIC_CAMPAIGN_IMAGE_PLACEHOLDER;
}

function uniqueImageUrls(sources: readonly (string | null | undefined)[]): string[] {
  return [...new Set(sources
    .filter((url): url is string => typeof url === "string" && !!url.trim())
    .map((url) => url.trim())
    .filter((url) => !RETIRED_CLOUDINARY_IMAGE.test(url)))];
}

export interface ProjectImageAttempt {
  src: string;
  srcSet?: string;
}

/** Try the bandwidth-saving URL first, then the untouched stored URL.
 * Some old Drive/Cloudinary assets do not accept rewritten transformations.
 * Only after both fail should we try another picture from the same campaign. */
export function projectImageAttempts(
  sources: readonly (string | null | undefined)[],
  width: number,
): ProjectImageAttempt[] {
  const attempts: ProjectImageAttempt[] = [];
  for (const original of uniqueImageUrls(sources)) {
    const optimized = imageUrl(original, width);
    if (optimized && optimized !== original) {
      attempts.push({ src: optimized, srcSet: imageSrcSet(original) });
    }
    attempts.push({ src: original });
  }
  return attempts;
}
