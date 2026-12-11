import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p: string) => fs.readFileSync(p, "utf8");

// 2026-12-11: new "impact in numbers" and "achievements" sections on the About page, matching
// the handoff design. Pins that the component actually renders them and that every locale's
// `about` namespace carries the new keys (not just Arabic) so the page doesn't fall back to
// raw keys for the other 18 languages.

test("the About page renders impact stats, both charts, and the achievements gallery", () => {
  const src = read("components/minbar/about/AboutPage.tsx");
  assert.match(src, /IMPACT_STATS\.map/);
  assert.match(src, /<DonutChart segments=\{DISTRIBUTION\} \/>/);
  assert.match(src, /<BarChart/);
  assert.match(src, /ACHIEVEMENTS\.map/);
  assert.match(src, /miaPath\("reports", locale\)/);
});

test("every locale's `about` namespace carries the new impact/achievements keys", () => {
  const locales = fs.readdirSync("i18n/messages").filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
  const required = [
    "impactTitle", "impactSubtitle", "statFamilies", "statProjects", "statPreachers", "statCountries",
    "growthChartTitle", "distributionChartTitle", "achievementsTitle", "achievementsSubtitle", "achievementsCta",
    "achievement1Title", "achievement1Area", "achievement2Title", "achievement2Area", "achievement3Title", "achievement3Area",
  ];
  assert.ok(locales.length >= 19, "expected the full locale catalog");
  for (const locale of locales) {
    const about = JSON.parse(read(`i18n/messages/${locale}.json`)).about ?? {};
    for (const key of required) {
      assert.ok(typeof about[key] === "string" && about[key].length > 0, `${locale}.json is missing about.${key}`);
    }
  }
});
