import { hasAnyDashboardRoutePermission, userHasDashboardPermission } from "@/lib/dashboard/permissions";

type UserLike = Parameters<typeof userHasDashboardPermission>[0];

/**
 * Who may use `/api/upload` for general media (campaign, blog, slide, category images).
 *
 * Only the team: an ADMIN, or a STAFF member who holds at least one dashboard section. A donor
 * account is created by anyone who registers, so it must never reach the shared Cloudinary
 * folder (it could fill the quota or delete another section's image through DELETE).
 * Donors keep one narrow door: their own profile photo, see `canUploadAvatar`.
 */
export function canManageSiteMedia(user: UserLike): boolean {
  if (!user?.role) return false;
  if (user.role === "ADMIN") return true;
  return user.role === "STAFF" && hasAnyDashboardRoutePermission(user);
}

export function canUploadAvatar(user: UserLike & { id?: string | null }): boolean {
  return Boolean(user?.role && user.id);
}

export type RasterImageKind = "jpeg" | "png" | "gif" | "webp" | "avif";

/**
 * The real format of an image from its first bytes, or null when it is not a raster image the site
 * accepts. The browser-declared MIME type is only a claim; this is what the bytes say. SVG is
 * deliberately not a raster kind: it can carry script, so avatars never accept it.
 */
export function sniffRasterImage(bytes: Uint8Array): RasterImageKind | null {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return "gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "webp";
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70 && b[8] === 0x61 && b[9] === 0x76 && b[10] === 0x69 && (b[11] === 0x66 || b[11] === 0x73)) return "avif";
  return null;
}
