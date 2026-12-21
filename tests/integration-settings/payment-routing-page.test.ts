import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/**
 * The payment-routing page, after the owner read it and said it had duplicates
 * and things that were not right. He was right on both counts, and the worst
 * of it was a control that did nothing at all.
 */

const DIR = "app/(dashboard)/dashboard/payments/routing";
const read = (name: string) => fs.readFileSync(`${DIR}/${name}`, "utf8");

/* ── the country list ─────────────────────────────────────────────────────── */

/** The deny-list the component actually uses, read out of the source. */
function denyList(): Set<string> {
  const source = read("DonorGatewayOverrides.tsx");
  const codes = new Set<string>();
  for (const group of ["WITHDRAWN_CODES", "RESERVED_CODES"]) {
    const block = source.match(new RegExp(`const ${group} = \\[([^\\]]*)\\]`, "s"))?.[1];
    assert.ok(block, `${group} is missing`);
    for (const match of block.matchAll(/"([A-Z]{2})"/g)) codes.add(match[1]);
  }
  return codes;
}

/**
 * Rebuilds the dropdown the way the component does — all 676 combinations
 * through ICU, minus the deny-list — and checks the result against ICU itself.
 * Not circular: the deny-list is the thing under test, ICU is the evidence.
 */
function dropdown(lang: string) {
  const names = new Intl.DisplayNames([lang, "en"], { type: "region" });
  const denied = denyList();
  const list: Array<{ code: string; name: string }> = [];
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      const name = names.of(code);
      if (name && name !== code && !denied.has(code)) list.push({ code, name });
    }
  }
  return list;
}

test("no country appears twice in the dropdown", () => {
  /* ICU answers for historical codes under their MODERN names, so the list
     showed "ألمانيا" twice — DD is East Germany — along with "اليمن" twice,
     "صربيا" three times and "روسيا" twice. Picking the wrong twin wrote a rule
     against a code no donor's IP or phone resolves to, and nothing said so. */
  for (const lang of ["ar", "en"]) {
    const seen = new Map<string, string>();
    for (const entry of dropdown(lang)) {
      const already = seen.get(entry.name);
      assert.equal(already, undefined, `${lang}: "${entry.name}" is offered as both ${already} and ${entry.code}`);
      seen.set(entry.name, entry.code);
    }
  }
});

test("the twins that caused it are the ones removed, and the live code survives", () => {
  const denied = denyList();
  const pairs: Array<[string, string]> = [
    ["DD", "DE"], ["YD", "YE"], ["SU", "RU"], ["RH", "ZW"], ["VD", "VN"],
    ["UK", "GB"], ["DY", "BJ"], ["HV", "BF"], ["TP", "TL"], ["NH", "VU"],
    ["AN", "CW"], ["BU", "MM"], ["FX", "FR"], ["ZR", "CD"], ["YU", "RS"], ["CS", "RS"],
  ];
  for (const [withdrawn, live] of pairs) {
    assert.ok(denied.has(withdrawn), `${withdrawn} is withdrawn and must not be offered`);
    assert.ok(!denied.has(live), `${live} is a real country and must stay`);
  }
});

test("the countries this charity actually routes are all still there", () => {
  const codes = new Set(dropdown("ar").map((entry) => entry.code));
  for (const code of ["SA", "TR", "DE", "FR", "GB", "US", "CA", "EG", "MA", "DZ", "PS", "JO", "KW", "QA", "AE", "YE"]) {
    assert.ok(codes.has(code), `${code} must be selectable`);
  }
});

test("groupings and reservations are not offered as countries", () => {
  const codes = new Set(dropdown("ar").map((entry) => entry.code));
  for (const code of ["EU", "EZ", "UN", "QO", "ZZ", "IC", "EA", "AC", "TA", "CP", "DG", "CQ"]) {
    assert.ok(!codes.has(code), `${code} is not a country`);
  }
});

/* ── the dead toggle ──────────────────────────────────────────────────────── */

test("the Saudi toggle is gone and cannot be written from the dashboard", () => {
  /* It wrote `payforSaudiRoutingEnabled`, which `payment-routing-server.ts` has
     ignored since the 2026-11-17 migration: saudiEnabled is
     `saudiSetting && !saudiMigrated`, and the marker makes that always false.
     So it showed "off" while the country rule routed Saudi donors, and turning
     it on changed nothing. */
  assert.ok(!fs.existsSync(`${DIR}/SaudiRouting.tsx`));
  for (const file of fs.readdirSync(DIR)) {
    assert.doesNotMatch(read(file), /payforSaudiRoutingEnabled/, `${file}`);
  }
  assert.match(
    fs.readFileSync("lib/donations/payment-routing-server.ts", "utf8"),
    /const saudiEnabled = saudiSetting && !prefs\?\.saudiMigrated;/,
    "the fallback path itself is unchanged",
  );
});

test("the results panel no longer claims to be the toggle's own", () => {
  const report = read("SaudiPayforReport.tsx");
  assert.match(report, /مهما كان مصدرها/, "it reports on whichever rule is routing, not on a switch");
  assert.match(report, /loadedOnce/, "and shows a skeleton before the first answer");
  assert.match(report, /لا توجد محاولات في آخر 72 ساعة/, "with a real empty state");
});

/* ── saying "none" only when it is true ───────────────────────────────────── */

test("the lists wait for their first answer before saying they are empty", () => {
  /* "لا يوجد متبرعون محوَّلون" appeared for seconds while twenty-four were
     stored, and "لا توجد قواعد دول" while the Saudi rule was routing live
     traffic. Both are the component's initial empty arrays, not findings. */
  const ui = read("DonorGatewayOverrides.tsx");
  assert.match(ui, /const \[loaded, setLoaded\] = useState\(false\)/);
  assert.match(ui, /finally \{ setLoaded\(true\); \}/, "set whichever way the request ends");
  for (const empty of ["لا يوجد متبرعون محوَّلون", "لا توجد قواعد دول", "لا توجد تحويلات بعد"]) {
    const index = ui.indexOf(empty);
    assert.ok(index > 0, `${empty} not found`);
    const before = ui.slice(Math.max(0, index - 200), index);
    assert.match(before, /!loaded \?/, `"${empty}" can still be shown before the data arrives`);
  }
});

/* ── one control, one place ───────────────────────────────────────────────── */

test("the Albaraka 2D/3D default lives on exactly one screen", () => {
  /* It was on the payment settings page and on the security console, both
     writing the same GlobalSettings field. One store, two identical switches. */
  const writers = [
    "app/(dashboard)/dashboard/general/payment-gateways/page.tsx",
    "app/(dashboard)/dashboard/security/ChannelSwitches.tsx",
  ].filter((path) => /albarakaDefaultVerificationMode/.test(fs.readFileSync(path, "utf8")));
  assert.deepEqual(writers, ["app/(dashboard)/dashboard/general/payment-gateways/page.tsx"]);
});

test("the three payment screens point at each other instead of repeating each other", () => {
  assert.match(read("page.tsx"), /\/dashboard\/general\/payment-gateways/, "routing links to the gateway settings");
  const channels = fs.readFileSync("app/(dashboard)/dashboard/security/ChannelSwitches.tsx", "utf8");
  assert.match(channels, /\/dashboard\/general\/payment-gateways/);
  assert.match(channels, /\/dashboard\/payments\/routing/);
});

test("the stated order of the rules matches the order the router applies them", () => {
  /* The page claimed donor → country → main gateway. The router is
     `override ?? rule?.gateway ?? (trialMatched ? "PAYFOR" : baseline)`, so the
     claim is true once the dead Saudi step between them is gone. */
  const header = read("page.tsx");
  assert.match(header, /استثناء متبرع بعينه يسبق قاعدة الدولة، وقاعدة الدولة تسبق البوابة الرئيسية/);
  assert.match(
    fs.readFileSync("lib/donations/payment-routing.ts", "utf8"),
    /override \?\? rule\?\.gateway \?\?/,
    "donor first, then country",
  );
});

test("every word on these screens is translated into English and Turkish", () => {
  for (const lang of ["en", "tr"]) {
    const catalog = JSON.parse(fs.readFileSync(`lib/dashboard/i18n/catalog/${lang}.json`, "utf8")) as Record<string, string>;
    for (const file of fs.readdirSync(DIR).filter((name) => name.endsWith(".tsx"))) {
      for (const match of read(file).matchAll(/dt\("([^"]+)"/g)) {
        assert.ok(catalog[match[1]], `${lang}: ${file}: ${match[1]}`);
      }
    }
  }
});
