import assert from "node:assert/strict";
import test from "node:test";
import {
  validateMedia,
  mediaKindForMime,
  normalizeMime,
  isAllowedCloudinaryUrl,
  looksLikePdf,
  MEDIA_LIMITS,
} from "../../lib/communication/whatsapp-template-media-validation";

/**
 * Task #29(c) re-verify: template header-media upload (app/api/templates/whatsapp/media-sample/route.ts)
 * had zero direct test coverage for its validation rules before this session, even though the route
 * itself looked correct on reading it (MIME allow-list, size ceilings checked against both the
 * declared and the actually-fetched size, a Cloudinary-host allow-list before re-fetching a URL, and
 * a PDF magic-byte check so a renamed non-PDF can't pass as a document). This file pins that
 * behaviour down now that the pure rules live in their own module.
 */

test("each media kind only accepts its own allowed MIME types", () => {
  assert.equal(mediaKindForMime("image/jpeg"), "IMAGE");
  assert.equal(mediaKindForMime("image/png"), "IMAGE");
  assert.equal(mediaKindForMime("video/mp4"), "VIDEO");
  assert.equal(mediaKindForMime("application/pdf"), "DOCUMENT");
  assert.equal(mediaKindForMime("image/gif"), null);
  assert.equal(mediaKindForMime("application/zip"), null);
  assert.equal(mediaKindForMime(""), null);
});

test("validateMedia accepts a file within its kind's size ceiling", () => {
  const result = validateMedia("image/jpeg", MEDIA_LIMITS.IMAGE.maxBytes);
  assert.deepEqual(result, { ok: true, kind: "IMAGE" });
});

test("validateMedia rejects a file one byte over its kind's size ceiling", () => {
  const result = validateMedia("image/jpeg", MEDIA_LIMITS.IMAGE.maxBytes + 1);
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.status, 413);
});

test("validateMedia rejects zero-byte, negative, and non-integer sizes", () => {
  for (const size of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const result = validateMedia("image/jpeg", size);
    assert.equal(result.ok, false, `size=${size} must be rejected`);
  }
});

test("validateMedia rejects an unsupported MIME type regardless of size", () => {
  const result = validateMedia("image/gif", 100);
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.status, 400);
});

test("each media kind enforces its own distinct ceiling, not a shared one", () => {
  assert.equal(validateMedia("video/mp4", MEDIA_LIMITS.IMAGE.maxBytes + 1).ok, true);
  assert.equal(validateMedia("application/pdf", MEDIA_LIMITS.VIDEO.maxBytes + 1).ok, true);
  assert.equal(validateMedia("image/jpeg", MEDIA_LIMITS.VIDEO.maxBytes).ok, false);
});

test("normalizeMime maps a vendor PDF alias and a generic octet-stream to the real type by extension", () => {
  assert.equal(normalizeMime("application/x-pdf", "doc.pdf"), "application/pdf");
  assert.equal(normalizeMime("application/octet-stream", "doc.pdf"), "application/pdf");
  assert.equal(normalizeMime("application/octet-stream", "photo.jpg"), "image/jpeg");
  assert.equal(normalizeMime("application/octet-stream", "photo.jpeg"), "image/jpeg");
  assert.equal(normalizeMime("application/octet-stream", "photo.png"), "image/png");
  assert.equal(normalizeMime("application/octet-stream", "clip.mp4"), "video/mp4");
});

test("normalizeMime keeps a real, already-correct MIME type as-is", () => {
  assert.equal(normalizeMime("image/png", "whatever.bin"), "image/png");
});

test("normalizeMime falls back to the (useless) octet-stream when the extension is unrecognized too", () => {
  assert.equal(normalizeMime("application/octet-stream", "mystery.xyz"), "application/octet-stream");
});

test("only an https Cloudinary-hosted URL is trusted back as the uploaded file", () => {
  assert.equal(isAllowedCloudinaryUrl("https://res.cloudinary.com/demo/image/upload/v1/x.jpg"), true);
  assert.equal(isAllowedCloudinaryUrl("http://res.cloudinary.com/demo/image/upload/v1/x.jpg"), false, "plain http must be rejected");
  assert.equal(isAllowedCloudinaryUrl("https://evil.example.com/res.cloudinary.com/x.jpg"), false, "a lookalike host must be rejected");
  assert.equal(isAllowedCloudinaryUrl("https://res.cloudinary.com.evil.example.com/x.jpg"), false, "a suffix-matched host must be rejected");
  assert.equal(isAllowedCloudinaryUrl("not a url"), false);
  assert.equal(isAllowedCloudinaryUrl(""), false);
});

test("looksLikePdf requires the real %PDF- magic bytes, a renamed file cannot pass", () => {
  const realPdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.from("rest of a real pdf")]);
  const renamedJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]); // real JPEG header, named .pdf
  assert.equal(looksLikePdf(new Uint8Array(realPdf)), true);
  assert.equal(looksLikePdf(new Uint8Array(renamedJpeg)), false);
  assert.equal(looksLikePdf(new Uint8Array(0)), false);
});

test("looksLikePdf finds the magic bytes even if they are not at offset zero, within the first 1KB", () => {
  const padded = Buffer.concat([Buffer.alloc(100, 0x20), Buffer.from("%PDF-1.7")]);
  assert.equal(looksLikePdf(new Uint8Array(padded)), true);
});
