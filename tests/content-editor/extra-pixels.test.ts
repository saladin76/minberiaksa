import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_EXTRA_PIXELS,
  parseExtraPixelsInput,
  publicExtraPixels,
  readStoredExtraPixels,
  resolvePixelIds,
} from "../../lib/tracking/extra-pixels";

const meta = (pixelId: string, name = "حملة", extra: Record<string, unknown> = {}) => ({ platform: "meta", pixelId, name, ...extra });

test("extra pixels: any number of named pixels per platform is accepted and ids are validated per platform", () => {
  const many = Array.from({ length: 60 }, (_, i) => meta(String(1000000 + i), `حملة ${i}`));
  const parsed = parseExtraPixelsInput([
    ...many,
    { platform: "tiktok", pixelId: "C1ABCDEFGHIJ23456789", name: "TikTok الخليج" },
    { platform: "x", pixelId: "o1abc", name: "X تركيا" },
  ]);
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.pixels.length, 62);

  for (const bad of [meta("12ab"), meta("not-digits"), { platform: "tiktok", pixelId: "short", name: "n" }, { platform: "x", pixelId: "has space", name: "n" }, { platform: "ga4", pixelId: "G-1", name: "n" }]) {
    const result = parseExtraPixelsInput([bad]);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.index, 0);
  }
});

test("extra pixels: a name is required, duplicates are rejected, the list is bounded", () => {
  assert.deepEqual(parseExtraPixelsInput([meta("1234567", "  ")]), { ok: false, error: "EXTRA_PIXEL_NAME_REQUIRED", index: 0 });
  assert.deepEqual(parseExtraPixelsInput([meta("1234567"), meta("1234567", "ثاني")]), { ok: false, error: "DUPLICATE_EXTRA_PIXEL", index: 1 });
  assert.deepEqual(parseExtraPixelsInput("nope"), { ok: false, error: "INVALID_EXTRA_PIXELS" });
  assert.deepEqual(parseExtraPixelsInput(new Array(MAX_EXTRA_PIXELS + 1).fill(meta("1234567"))), { ok: false, error: "TOO_MANY_EXTRA_PIXELS" });
  const trimmed = parseExtraPixelsInput([meta(" 1234567 ", "  اسم   طويل  ")]);
  assert.equal(trimmed.ok, true);
  if (trimmed.ok) {
    assert.equal(trimmed.pixels[0].pixelId, "1234567");
    assert.equal(trimmed.pixels[0].name, "اسم طويل");
    assert.equal(trimmed.pixels[0].enabled, true);
  }
});

test("extra pixels: the public list carries enabled pixels only, ids and platform, never the internal name", () => {
  const stored = [meta("1111111", "سرّي 1"), meta("2222222", "سرّي 2", { enabled: false }), { platform: "tiktok", pixelId: "C1ABCDEFGHIJ23456789", name: "سرّي 3" }];
  const pub = publicExtraPixels(stored);
  assert.deepEqual(pub, [{ platform: "meta", pixelId: "1111111" }, { platform: "tiktok", pixelId: "C1ABCDEFGHIJ23456789" }]);
  assert.ok(!JSON.stringify(pub).includes("سرّي"));
});

test("extra pixels: malformed stored rows are skipped instead of breaking the page config", () => {
  assert.deepEqual(readStoredExtraPixels(undefined), []);
  assert.deepEqual(readStoredExtraPixels("x"), []);
  const rows = readStoredExtraPixels([null, 5, { platform: "meta" }, { platform: "meta", pixelId: "</script>", name: "x" }, meta("3333333", "سليم")]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].pixelId, "3333333");
});

test("extra pixels: ids to load put the primary first and never repeat an id", () => {
  const ids = resolvePixelIds({
    facebookPixelId: "1111111",
    tiktokPixelId: null,
    xPixelId: "o1abc",
    extraPixels: [
      { platform: "meta", pixelId: "1111111" },
      { platform: "meta", pixelId: "2222222" },
      { platform: "tiktok", pixelId: "C1ABCDEFGHIJ23456789" },
      { platform: "x", pixelId: "O1ABC" },
      { platform: "meta", pixelId: "bad id" },
    ],
  });
  assert.deepEqual(ids.meta, ["1111111", "2222222"]);
  assert.deepEqual(ids.tiktok, ["C1ABCDEFGHIJ23456789"]);
  assert.deepEqual(ids.x, ["o1abc"]);
  assert.deepEqual(resolvePixelIds(null), { meta: [], tiktok: [], x: [] });
});
