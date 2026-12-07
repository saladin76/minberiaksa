import test from "node:test";
import assert from "node:assert/strict";
import { metaAdReference } from "../../lib/attribution/meta-ad-reference";
import { classifySourceChannel } from "../../lib/attribution/source-channel";
import { resolveDonationSourceSignals } from "../../lib/attribution/source-signals";

test("the unified template gives all three ids and the real names", () => {
  const ref = metaAdReference({ utm_source: "fb", utm_medium: "paid", utm_campaign: "Retargeting", utm_content: "‎الددو | زكاة‎", campaign_id: "120250943861740107", adset_id: "120250943861760107", ad_id: "120250944682420107", fbclid: "x" });
  assert.deepEqual(ref, {
    campaign: { id: "120250943861740107", name: "Retargeting" },
    adset: { id: "120250943861760107", name: null },
    ad: { id: "120250944682420107", name: "الددو | زكاة" },
  });
});

test("templates seen in production: the ad set id in utm_term, or ids where names belong", () => {
  // Arabic account: utm_campaign holds the ad set's name, utm_term its id.
  const arabic = metaAdReference({ utm_source: "fb", utm_medium: "paid_social", utm_campaign: "Video Views", utm_content: "الددو | زكاة", utm_term: "120250943861760107" });
  assert.equal(arabic?.adset.id, "120250943861760107");
  assert.equal(arabic?.campaign.id, null);
  assert.equal(arabic?.campaign.name, "Video Views");
  // Turkish account: ids in utm_campaign and utm_content.
  const turkish = metaAdReference({ utm_source: "ig", utm_campaign: "120250175904320575", utm_content: "120250175904430575" });
  assert.deepEqual(turkish?.campaign, { id: "120250175904320575", name: null });
  assert.deepEqual(turkish?.ad, { id: "120250175904430575", name: null });
});

test("no card without an id, for other platforms, or for unfilled macros", () => {
  assert.equal(metaAdReference({ utm_source: "fb", utm_campaign: "Europe", utm_term: "RE | Value", utm_content: "تزكيات" }), null, "names only");
  assert.equal(metaAdReference({ utm_source: "google", utm_medium: "cpc", utm_term: "120250943861760107" }), null, "a Google keyword is not an ad set");
  assert.equal(metaAdReference({ utm_source: "fb", ad_id: "{{ad.id}}", utm_campaign: "2026" }), null, "an unfilled macro and a short number are not ids");
  assert.equal(metaAdReference(null), null);
});

test("every value Meta writes for site_source_name is recognised as Meta", () => {
  for (const source of ["fb", "ig", "an", "msg"]) {
    assert.equal(resolveDonationSourceSignals({ utm_source: source, utm_medium: "paid" }).platform, "meta", source);
  }
  assert.equal(classifySourceChannel({ utm_source: "msg", utm_medium: "paid" }), "facebook", "Messenger placements");
  assert.equal(classifySourceChannel({ utm_source: "ig", utm_medium: "paid" }), "instagram");
});
