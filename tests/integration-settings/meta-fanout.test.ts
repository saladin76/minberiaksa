import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { pixelAppliesToCountry } from "../../lib/tracking/extra-pixels";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

test("country rules decide which extra Meta pixels receive a server event", () => {
  assert.equal(pixelAppliesToCountry({ countryMode: "only", countries: ["SA", "AE"] }, "sa"), true);
  assert.equal(pixelAppliesToCountry({ countryMode: "only", countries: ["SA"] }, "TR"), false);
  assert.equal(pixelAppliesToCountry({ countryMode: "only", countries: ["SA"] }, null), false);
  assert.equal(pixelAppliesToCountry({ countryMode: "except", countries: ["SA"] }, "SA"), false);
  assert.equal(pixelAppliesToCountry({ countryMode: "all", countries: [] }, "TR"), true);
});

test("one CAPI token fans the same event out to the extra Meta pixels, never test events", () => {
  const src = read("lib/tracking/meta-capi.ts");
  assert.match(src, /getMetaExtraTargets/);
  assert.match(src, /if \(!event\.test_event_code\)/);
  assert.match(src, /pixelAppliesToCountry\(t, country\)/);
  assert.match(src, /postToPixel\(t\.pixelId, c\.accessToken, payload, event\)/);
  assert.match(src, /return primary;/);
});

test("Meta tab, donation-country picker and main/extra swap are wired", () => {
  const ws = read("app/(dashboard)/dashboard/platform-connections/tracking/_components/TrackingWorkspace.tsx");
  assert.match(ws, /\["meta", "Meta"\]/);
  assert.match(ws, /section="meta"/);
  const card = read("app/(dashboard)/dashboard/platform-connections/tracking/_components/MetaPixelsCard.tsx");
  assert.match(card, /\/api\/admin\/tracking\/donation-countries/);
  const route = read("app/api/admin/tracking/donation-countries/route.ts");
  assert.match(route, /donorCountryCode/);
  assert.match(route, /requireAdminOrDashboardPermission/);
});
