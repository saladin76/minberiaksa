import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { HOME_FILTER_DEFAULTS, homeFiltersAreModified } from "../../lib/dashboard/home-filter-defaults";

const page = fs.readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8");
const list = fs.readFileSync("app/api/donations/route.ts", "utf8");
const exportRoute = fs.readFileSync("app/api/admin/donations/export/route.ts", "utf8");
const dialog = fs.readFileSync("components/dashboard/ExportReportDialog.tsx", "utf8");

test("the list accepts several sources, as the chart does", () => {
  // Measured on 2026-12-07: Facebook + Instagram gave 171 on the indicators and 397 (everything) in the list.
  assert.match(list, /searchParams\.get\("source"\) \?\? ""\)\.split\(","\)/);
  assert.match(list, /sourceChannel: \{ in: sourceValues \}/);
  assert.doesNotMatch(list, /DONATION_SOURCE_CHANNELS\.includes\(sourceParam\)/);
});

test("the export reads the same filters as the list on screen", () => {
  assert.match(exportRoute, /resolveDonationRelationFilterIds\(\{ campaignId, categoryId \}\)/, "several projects or categories");
  assert.match(exportRoute, /dashboardLocaleWhere\(locale\)/);
  assert.match(exportRoute, /dashboardCountryWhere\(country\)/);
  assert.doesNotMatch(exportRoute, /items: \{ some: \{ campaignId \} \}/, "an exact match on \"a,b\" exported nothing");
  assert.match(exportRoute, /sp\.get\("dateBasis"\) === "accounting"/, "settled-day calendar is opt-in, as in the list");
  assert.match(exportRoute, /overviewRecoveredByDonationId/);
  for (const key of ["source", "userId", "dateBasis", "hideRecoveredFailures"]) assert.match(dialog, new RegExp(`params\\.set\\("${key}"`), key);
  assert.match(page, /source: donationSourceFilter,\s*userId: selectedUserId,/);
  assert.match(page, /البحث النصي في الجدول لا يُطبَّق على التقرير/, "the one filter the report cannot apply is stated");
});

test("the list and chart do not wait for the statistics request", () => {
  assert.doesNotMatch(page, /if \(loading\) return;\s*setDonationsPage\(1\)/);
  assert.doesNotMatch(page, /if \(loading\) \{\s*return <LoadingSkeleton/);
  assert.match(page, /useLiveDonationRefresh\(\(\) => fetchDonations\(1, false, true\), donationsPage === 1\)/);
  assert.match(page, /const statsUnavailable = !loading && !stats;/);
});

test("split charts follow the indicators, and the one that cannot says so", () => {
  assert.match(page, /value: scoped\.paidAmountUSD,\s*count: scoped\.paidCount,/);
  assert.match(page, /count: scoped\.failedCount,/);
  assert.match(page, /const oneTimeTotal = scoped\.oneTimeAmountUSD;/);
  assert.match(page, /splitIgnoresFilters \? \(/);
});

test("a live refresh that finds a change reloads the indicators in place", () => {
  assert.match(page, /liveListSignature\.current !== signature\) \{\s*void fetchChartData\(true\);\s*void fetchTodayData\(true\);/);
  assert.match(page, /if \(!quiet\) \{\s*chartLoadingRef\.current = true;\s*setChartLoading\(true\);/);
  assert.match(page, /if \(quiet && chartLoadingRef\.current\) return;/, "a quiet refresh never supersedes a filter-change load");
});

test("chips name every chosen category and project, and clear-all sees the source filter", () => {
  assert.match(page, /pickList\(selectedCategory\)\.map\(\(id\) => categories\.find/);
  assert.match(page, /pickList\(selectedCampaign\)\.map\(\(id\) => campaigns\.find/);
  assert.equal(homeFiltersAreModified({ ...HOME_FILTER_DEFAULTS, source: "facebook,instagram" }), true);
});
