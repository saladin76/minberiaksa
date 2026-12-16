import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// Clarity (7 days): /tr/search INP 2000 ms. The results grid painted up to 48 original
// uploads as CSS backgrounds, all fetched at once. They are now sized, lazy <img> tags.
test("search results use sized lazy images, not full-size CSS backgrounds", () => {
  const src = fs.readFileSync("app/[locale]/search/page.tsx", "utf8");
  assert.match(src, /imageUrl\(item\.image, 120\)/);
  assert.match(src, /loading="lazy"/);
  assert.doesNotMatch(src, /backgroundImage/);
});
