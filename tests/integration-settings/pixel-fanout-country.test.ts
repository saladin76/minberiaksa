import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { resolveFanoutCountry } from "../../lib/tracking/fanout-country";

test("the server picks the extra pixel by the checkout IP country, like the browser does", async () => {
  const lookup = async (ip: string) => (ip === "1.2.3.4" ? { countryCode: "sa" } : null);
  assert.equal(await resolveFanoutCountry("1.2.3.4", "TR", lookup), "SA");
});

test("without an IP answer the donor profile country is the fallback", async () => {
  const none = async () => null;
  assert.equal(await resolveFanoutCountry("9.9.9.9", "tr", none), "TR");
  assert.equal(await resolveFanoutCountry(null, "TR", none), "TR");
  const failing = async () => { throw new Error("provider down"); };
  assert.equal(await resolveFanoutCountry("9.9.9.9", "EG", failing), "EG");
});

test("no signal at all yields no country, so only-pixels stay off", async () => {
  assert.equal(await resolveFanoutCountry(undefined, "XX", async () => null), null);
  assert.equal(await resolveFanoutCountry("1.1.1.1", null, async () => ({ countryCode: "??" })), null);
});

test("Conversion API fan-out uses that resolver and only looks the IP up when a country rule exists", () => {
  const src = fs.readFileSync("lib/tracking/meta-capi.ts", "utf8");
  assert.match(src, /hasCountryRules\(extras\)/);
  assert.match(src, /resolveFanoutCountry\(event\.user_data\.client_ip_address \?\? event\.user_data\.client_ip, event\.user_data\.country_code, lookupIpGeo\)/);
  assert.match(src, /pixelAppliesToCountry\(t, country\)/);
});
