import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SLUGS, LOCALIZED_SLUGS, slugFor, miaPath, miaCanonicalPath, routeForPathname } from "../../lib/minbar/routes";
import { redirectLegacyPath } from "../../lib/minbar/slug-routing";

// 2026-12-11: the recurring-donation-plan wizard moves from the bare "ramadan" slug to its own
// canonical "ramadan-schedule" (the bare slug is being freed for the new PDF-matching landing
// page). Pins: the canonical slug works everywhere, each locale's own nav-label spelling
// 301s to it, and the old bare "/ramadan" URL still serves (via the re-export) rather than 404ing.

test("ramadanSchedule has a canonical slug distinct from the bare 'ramadan' the old wizard used", () => {
  assert.equal(SLUGS.ramadanSchedule, "ramadan-schedule");
});

test("every locale with its own nav spelling 301s to the canonical slug", () => {
  for (const [locale, overrides] of Object.entries(LOCALIZED_SLUGS)) {
    const localized = overrides?.ramadanSchedule;
    if (!localized) continue;
    assert.equal(slugFor("ramadanSchedule", locale), localized, `${locale} should link to its own spelling`);
    const target = redirectLegacyPath(`/${locale}/${localized}`);
    assert.equal(target, `/${locale}/ramadan-schedule`, `${locale}'s "${localized}" should redirect to canonical`);
  }
});

test("internal links use the canonical slug so a click is not a 301 + RSC 307 chain", () => {
  for (const locale of Object.keys(LOCALIZED_SLUGS)) {
    assert.equal(miaCanonicalPath("ramadanSchedule", locale), `/${locale}/ramadan-schedule`);
  }
  for (const file of ["components/minbar/shell/Header.tsx", "components/minbar/ramadan/RamadanHome.tsx", "components/minbar/ramadan/RamadanPage.tsx", "app/[locale]/profile/page.tsx"]) {
    const src = fs.readFileSync(file, "utf8");
    assert.match(src, /miaCanonicalPath\("ramadanSchedule"/, `${file} should link to the canonical schedule URL`);
    assert.doesNotMatch(src, /miaPath\("ramadanSchedule"/, `${file} must not link to the redirecting localized alias`);
  }
});

test("a locale with no override falls back to the canonical slug", () => {
  assert.equal(slugFor("ramadanSchedule", "en"), "ramadan-schedule");
  assert.equal(miaPath("ramadanSchedule", "en"), "/en/ramadan-schedule");
});

test("the canonical route resolves back through routeForPathname", () => {
  assert.equal(routeForPathname("/ar/ramadan-schedule"), "ramadanSchedule");
  assert.equal(routeForPathname("/ar/jadwalat-ramadan"), "ramadanSchedule");
});

test("the old bare /ramadan path is not silently redirected away (it now serves the new landing page directly)", () => {
  assert.equal(redirectLegacyPath("/ar/ramadan"), null);
});

test("internal links no longer hardcode the bare /ramadan path", () => {
  for (const file of ["components/minbar/shell/Header.tsx", "components/minbar/ramadan/RamadanHome.tsx"]) {
    const src = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(src, /\$\{locale\}\/ramadan[`'"]/, `${file} should use miaPath("ramadanSchedule", locale) instead of a hardcoded path`);
    assert.match(src, /ramadanSchedule/, `${file} should reference the ramadanSchedule route`);
  }
});

// 2026-12: once the new "رمضان" landing page shipped, it took over the bare "ramadan" page file
// and the wizard's real implementation moved to its own canonical route instead  so the
// re-export direction from the original rename flipped. Pinned on the schedule page now, not the
// landing page, which is a different component entirely.
test("the wizard's canonical page renders the real wizard component, not a re-export", () => {
  const src = fs.readFileSync("app/[locale]/ramadan-schedule/page.tsx", "utf8");
  assert.match(src, /<RamadanPage /);
  assert.doesNotMatch(src, /export \{ default, generateMetadata \} from/);
});
