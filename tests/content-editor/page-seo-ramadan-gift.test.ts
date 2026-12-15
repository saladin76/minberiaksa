import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { managedPagePath, managedSeoPage } from "../../lib/content-editor/page-seo-registry";

test("Ramadan landing, Ramadan schedule and gift pages are managed from the SEO dashboard", () => {
  for (const key of ["ramadanLanding", "ramadanSchedule", "gift"]) assert.ok(managedSeoPage(key), key);
  assert.equal(managedPagePath("ramadanLanding", "ar"), "/ramadan");
  assert.equal(managedPagePath("gift", "en"), "/gift");
  assert.match(managedPagePath("ramadanSchedule", "ar"), /^\/.+/);
  const ar = JSON.parse(readFileSync("i18n/messages/ar.json", "utf8"));
  for (const key of ["ramadanLanding", "ramadanSchedule", "gift"]) {
    const page = managedSeoPage(key)! as { namespace: string; titleKeys: readonly string[]; descriptionKey: string };
    assert.ok(ar[page.namespace]?.[page.titleKeys[0]!], `${key} has a default title`);
    assert.ok(ar[page.namespace]?.[page.descriptionKey], `${key} has a default description`);
  }
});

test("the three public pages read their overrides through buildManagedPageMetadata", () => {
  for (const [file, key] of [["gift", "gift"], ["ramadan", "ramadanLanding"], ["ramadan-schedule", "ramadanSchedule"]]) {
    assert.match(readFileSync(`app/[locale]/${file}/page.tsx`, "utf8"), new RegExp(`buildManagedPageMetadata\\("${key}"`), file);
  }
});

test("the sitemap lists /ramadan and /gift only while their dashboard switch is on", () => {
  const source = readFileSync("lib/sitemap.ts", "utf8");
  assert.match(source, /if \(landing\.enabled\) switched\.push\(\.\.\.expand\(staticAlternates\("\/ramadan"\)/);
  assert.match(source, /if \(gift\.enabled\) switched\.push\(\.\.\.expand\(staticAlternates\("\/gift"\)/);
  assert.match(source, /\.\.\.supers, \.\.\.switched, \.\.\.statics/);
});
