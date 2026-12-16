import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";

/*
 * The zakat, Jerusalem and Al-Aqsa pages drew 0.8–3.5 MB originals straight
 * out of /public: a 48px avatar fetched a 1.6 MB photo and the zakat page alone
 * moved ~4.5 MB on a phone (Clarity: LCP 5.9 s, INP 780 ms, 96% mobile). Pictures
 * that big must go through the image optimizer (`imageUrl` / `imageSrcSet`).
 */

const PAGES = [
  "components/minbar/zakat/ZakatPage.tsx",
  "components/minbar/jerusalem/JerusalemPage.tsx",
  "components/minbar/aqsa/AqsaPage.tsx",
] as const;

const HEAVY = [
  "zakat-hero-coins.png",
  "zakat-eight-masarif.png",
  "zakat-tree.png",
  "sheikh-ikrima-sabri.jpg",
  "quds-aerial.png",
  "aqsa-hero-3d.png",
] as const;

test("the heavy originals are still large, so the optimizer is what keeps pages light", () => {
  for (const name of HEAVY) {
    assert.ok(statSync(`public/minbar/assets/${name}`).size > 500_000, `${name} shrank; re-check whether this guard is still needed`);
  }
});

test("pages never point an <img> src straight at a heavy original", () => {
  for (const page of PAGES) {
    const source = readFileSync(page, "utf8");
    assert.match(source, /from "@\/lib\/minbar\/image-url"/, `${page} must import the image helpers`);
    for (const name of HEAVY) {
      assert.doesNotMatch(source, new RegExp(`src=["']/minbar/assets/${name.replace(".", "\\.")}["']`), `${page} serves ${name} unoptimized`);
    }
  }
});

test("scholar avatars and card pictures are resized to the width they are drawn at", () => {
  const zakat = readFileSync("components/minbar/zakat/ZakatPage.tsx", "utf8");
  assert.match(zakat, /src=\{imageUrl\(image, 48\)\}/, "the 48px avatar must not fetch the full photo");
  assert.match(zakat, /src=\{imageUrl\(image, 340\)\}/, "two-column pictures are drawn at 340px");
  assert.match(zakat, /src=\{imageUrl\(ZAKAT_MASARIF, 300\)\}/, "the masarif picture is drawn at 300px");
});
