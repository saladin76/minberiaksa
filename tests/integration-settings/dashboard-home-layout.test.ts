import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SUPPORTED_LOCALES } from "../../lib/locales";

const page = fs.readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8");

test("filters come before the indicators, chart and list they control", () => {
  const filters = page.indexOf('<span>{dt("تصفية النتائج")}</span>');
  assert.ok(filters > 0);
  assert.ok(filters < page.indexOf('aria-label={dt("المؤشرات الأساسية")}'));
  assert.ok(filters < page.indexOf("{/* التحليلات */}"));
  assert.ok(filters > page.indexOf("<MetricSummaryBand"), "the all-time band is not filtered, so it stays above them");
});

test("the list shows amount and status right after the donor", () => {
  const head = page.slice(page.indexOf("<thead>"), page.indexOf("</thead>"));
  const order = ['dt("المتبرع")', 'dt("التبرع")', 'dt("الحالة")', 'dt("البوابة")', 'dt("دولة المتبرع")', 'dt("اللغة")'].map((label) => head.indexOf(label));
  assert.ok(order.every((at) => at >= 0));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  const row = page.slice(page.indexOf("donations.map((d) => ("));
  assert.ok(row.indexOf("<DonationFinancialStatus") < row.indexOf("<DonationTableCountryColumn"));
});

test("the language filter offers every site language and the two riyals are told apart", () => {
  assert.match(page, /SUPPORTED_LOCALES\.map\(\(code\) =>/);
  assert.doesNotMatch(page, /\["de", "Deutsch"\], \["__unset"/);
  assert.equal(SUPPORTED_LOCALES.length, 19);
  // Read as text: the module imports through the "@/" alias, which the deploy's compiled test run cannot resolve.
  const money = fs.readFileSync("lib/dashboard/format-dashboard-money.ts", "utf8");
  assert.match(money, /get SAR\(\) \{ return `\$\{dt\("ر\.س"\)\} `; \}/);
  assert.match(money, /get QAR\(\) \{ return `\$\{dt\("ر\.ق"\)\} `; \}/);
  assert.doesNotMatch(money, /(SAR|QAR): "﷼"/);
});

test("phones get two indicator cards per row and the amount axis has room", () => {
  assert.match(fs.readFileSync("components/dashboard/HomeDonationSummary.tsx", "utf8"), /grid grid-cols-1 gap-2 min-\[360px\]:grid-cols-2/, "two per row from 360px; one below, where a release gate measures 320px");
  assert.equal((page.match(/formatInSelectedCurrency\(Number\(v\), true\)\}\s*width=\{76\}/g) ?? []).length, 4);
});
