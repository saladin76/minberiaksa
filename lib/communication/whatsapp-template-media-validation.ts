/**
 * Pure validation rules for a WhatsApp template's header media (image/video/document sample), used
 * by app/api/templates/whatsapp/media-sample/route.ts. Pulled out so these rules — allowed MIME
 * types, size ceilings, and which hosts a Cloudinary URL may point at — are unit-testable without
 * the route's HTTP/Cloudinary/Meta plumbing around them.
 */
export const MEDIA_LIMITS: Record<string, { maxBytes: number; label: string; allowed: Set<string> }> = {
  IMAGE: {
    maxBytes: 5 * 1024 * 1024,
    label: "5MB",
    allowed: new Set(["image/jpeg", "image/png"]),
  },
  VIDEO: {
    maxBytes: 16 * 1024 * 1024,
    label: "16MB",
    allowed: new Set(["video/mp4"]),
  },
  DOCUMENT: {
    maxBytes: 100 * 1024 * 1024,
    label: "100MB",
    allowed: new Set(["application/pdf"]),
  },
};

export function mediaKindForMime(type: string): keyof typeof MEDIA_LIMITS | null {
  if (MEDIA_LIMITS.IMAGE.allowed.has(type)) return "IMAGE";
  if (MEDIA_LIMITS.VIDEO.allowed.has(type)) return "VIDEO";
  if (MEDIA_LIMITS.DOCUMENT.allowed.has(type)) return "DOCUMENT";
  return null;
}

export function normalizeMime(type: string, name: string): string {
  const normalized = type.trim().toLowerCase();
  if (normalized === "application/x-pdf") return "application/pdf";
  if (normalized && normalized !== "application/octet-stream") return normalized;
  const extension = name.toLowerCase().split(".").pop();
  if (extension === "pdf") return "application/pdf";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "png") return "image/png";
  if (extension === "mp4") return "video/mp4";
  return normalized;
}

export function validateMedia(type: string, size: number): { ok: true; kind: keyof typeof MEDIA_LIMITS } | { ok: false; error: string; status: number } {
  const kind = mediaKindForMime(type);
  if (!kind) return { ok: false, error: "نوع الملف غير مدعوم. استخدم JPG/PNG للصورة، MP4 للفيديو، أو PDF للمستند.", status: 400 };
  const limit = MEDIA_LIMITS[kind];
  if (!Number.isSafeInteger(size) || size <= 0 || size > limit.maxBytes) {
    return { ok: false, error: `حجم ${kind === "IMAGE" ? "الصورة" : kind === "VIDEO" ? "الفيديو" : "المستند"} يجب ألا يتجاوز ${limit.label}.`, status: 413 };
  }
  return { ok: true, kind };
}

/** Only a Cloudinary-hosted HTTPS URL may be fetched back and trusted as "the file we just signed for". */
export function isAllowedCloudinaryUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "res.cloudinary.com";
  } catch {
    return false;
  }
}

const PDF_MAGIC = Buffer.from("%PDF-");

/** The declared/claimed MIME type is never enough on its own for a PDF: confirm the actual bytes. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 1024)).includes(PDF_MAGIC);
}
