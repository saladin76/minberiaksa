import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  campaignWhereForDonationSearch,
  campaignTranslationWhereForDonationSearch,
  categoryWhereForDonationSearch,
  categoryTranslationWhereForDonationSearch,
  donationWhereForIds,
  donationWhereForDonorSearch,
  uniqueDonationIds,
  userWhereForDonorSearch,
  cardLast4SearchTerm,
} from "../../lib/dashboard/donation-search";

test("donation search matches donors by case-insensitive name, email or phone", () => {
  assert.deepEqual(userWhereForDonorSearch("  sample donor  "), {
    OR: [
      { name: { contains: "sample donor", mode: "insensitive" } },
      { email: { contains: "sample donor", mode: "insensitive" } },
      { phone: { contains: "sample donor", mode: "insensitive" } },
    ],
  });
});

test("donation search matches project and category titles in every locale", () => {
  assert.deepEqual(campaignWhereForDonationSearch("  Al-Quds  "), {
    title: { contains: "Al-Quds", mode: "insensitive" },
  });
  assert.deepEqual(campaignTranslationWhereForDonationSearch("  Al-Quds  "), {
    title: { contains: "Al-Quds", mode: "insensitive" },
  });
  assert.deepEqual(categoryWhereForDonationSearch("  Al-Quds  "), {
    name: { contains: "Al-Quds", mode: "insensitive" },
  });
  assert.deepEqual(categoryTranslationWhereForDonationSearch("  Al-Quds  "), {
    name: { contains: "Al-Quds", mode: "insensitive" },
  });
});

test("donation search joins through scalar donor IDs without querying ObjectId text", () => {
  assert.deepEqual(
    donationWhereForDonorSearch(["507f1f77bcf86cd799439011"], ["donation-id"]),
    {
      OR: [
        { donorId: { in: ["507f1f77bcf86cd799439011"] } },
        { id: { in: ["donation-id"] } },
      ],
    },
  );
});

test("project and category filters resolve through scalar donation IDs", () => {
  assert.deepEqual(donationWhereForIds(["one", "one", "two"]), {
    id: { in: ["one", "two"] },
  });
  assert.deepEqual(uniqueDonationIds(["one", "two"], ["two", "three"]), [
    "one",
    "two",
    "three",
  ]);
});

test("donations API performs the donor lookup before applying its scalar filter", () => {
  const source = readFileSync("app/api/donations/route.ts", "utf8");
  const helper = readFileSync("lib/dashboard/donation-search.ts", "utf8");
  const searchBlock = source.slice(
    source.indexOf("// Search donor/project/category fields"),
    source.indexOf("const localeWhere"),
  );

  assert.match(searchBlock, /prisma\.user\.findMany/);
  assert.match(searchBlock, /prisma\.campaign\.findMany/);
  assert.match(searchBlock, /campaignWhereForDonationSearch\(search\)/);
  assert.match(searchBlock, /prisma\.campaignTranslation\.findMany/);
  assert.match(searchBlock, /campaignTranslationWhereForDonationSearch\(search\)/);
  assert.match(searchBlock, /prisma\.category\.findMany/);
  assert.match(searchBlock, /categoryWhereForDonationSearch\(search\)/);
  assert.match(searchBlock, /prisma\.categoryTranslation\.findMany/);
  assert.match(searchBlock, /categoryTranslationWhereForDonationSearch\(search\)/);
  assert.match(searchBlock, /prisma\.donationItem\.findMany/);
  assert.match(searchBlock, /prisma\.donationCategoryItem\.findMany/);
  assert.match(searchBlock, /userWhereForDonorSearch\(search\)/);
  assert.match(searchBlock, /donationWhereForDonorSearch\(donorIds, matchingDonationIds\)/);
  assert.match(searchBlock, /donorIds\.length === 0 && matchingDonationIds\.length === 0/);
  assert.match(searchBlock, /providerOrderId: \{ contains: search/);
  assert.match(searchBlock, /\^\[a-f0-9\]\{24\}\$\/i\.test\(search\)/);
  assert.match(searchBlock, /cardLast4SearchTerm\(search\)/);
  assert.match(searchBlock, /donationIdsForCardLast4\(cardLast4\)/);
  assert.match(helper, /phone: \{ contains: term/);
  assert.match(source, /"providerRaw\.cardSummary\.last4": last4/);
  // A fixed `limit` on a raw find silently truncates any match past it, however high: page through
  // every batch via getMore instead of capping the result set.
  assert.match(source, /drainCursor\(/);
  assert.doesNotMatch(source, /find:\s*"Donation".*limit:/s);
  assert.doesNotMatch(searchBlock, /id:\s*\{\s*contains:/);
  assert.doesNotMatch(searchBlock, /donor:\s*\{/);
  assert.doesNotMatch(searchBlock, /items:\s*\{/);
  assert.doesNotMatch(searchBlock, /categoryItems:\s*\{/);
});

test("donations API applies project and category filters without relation traversal", () => {
  const source = readFileSync("app/api/donations/route.ts", "utf8");
  const filterBlock = source.slice(
    source.indexOf("// Resolve project/category links"),
    source.indexOf("// Search the donor's scalar fields"),
  );

  assert.match(filterBlock, /resolveDonationRelationFilterIds/);
  assert.match(filterBlock, /donationWhereForIds\(donationIds\)/);
  assert.match(filterBlock, /donationWhereForIds\(relationIds\.categoryDonationIds/);
  assert.doesNotMatch(filterBlock, /items:\s*\{\s*some:/);
  assert.doesNotMatch(filterBlock, /categoryItems:\s*\{\s*some:/);
});

test("dashboard chart and metrics share scalar donation relation filters", () => {
  const chart = readFileSync("app/api/admin/donations/chart/route.ts", "utf8");
  const stats = readFileSync("app/api/admin/stats/route.ts", "utf8");

  assert.match(chart, /resolveDonationRelationFilterIds/);
  assert.match(chart, /donationWhereForIds\(relationIds\.campaignDonationIds/);
  assert.match(stats, /resolveDonationRelationFilterIds/);
  assert.match(stats, /resolveSubscriptionRelationFilterIds/);
  assert.doesNotMatch(chart, /items:\s*\{\s*some:/);
  assert.doesNotMatch(stats, /base\.items\s*=\s*\{\s*some:/);
  assert.doesNotMatch(stats, /base\.OR\s*=\s*\[/);
});

test("changing dashboard category clears a selected project outside that category", () => {
  const source = readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8");
  // Several categories: a chosen project is kept only if it belongs to at least one of them (2026-11-21).
  assert.match(source, /setSelectedCategory\(pickValue\(next\)\)/);
  assert.match(source, /setSelectedCampaign\(\(cur\) => pickValue\(pickList\(cur\)\.filter\([^]*?next\.some\(\(cid\) => dashboardCampaignBelongsToCategory\(c, cid\)\)/);
});

test("donation-failed page has one hosted donation form instead of duplicate embeds", () => {
  const source = readFileSync("app/[locale]/donation-failed/page.tsx", "utf8");
  assert.equal((source.match(/<iframe\b/g) ?? []).length, 1);
  assert.match(source, /id="donate-again"/);
  assert.doesNotMatch(source, /CHARITY_GIVING_NOTICES/);
});

test("card last-4 search term is exactly 4 digits, nothing else", () => {
  assert.equal(cardLast4SearchTerm("1234"), "1234");
  assert.equal(cardLast4SearchTerm("  5678  "), "5678");
  assert.equal(cardLast4SearchTerm("123"), null, "too short to be a card suffix");
  assert.equal(cardLast4SearchTerm("12345"), null, "too long to be a card suffix");
  assert.equal(cardLast4SearchTerm("ahmed"), null, "letters mean a name");
  assert.equal(cardLast4SearchTerm("mohamed@example.com"), null);
});

test("card last-4 search accepts Eastern Arabic/Persian numerals and a masked-card prefix", () => {
  // An Arabic-first dashboard: an admin typing "٤٢٤٢" must match the same way "4242" does
  // (claude[bot] review, 2026-12-14) — phoneSearchTerms already normalizes these numerals.
  assert.equal(cardLast4SearchTerm("٤٢٤٢"), "4242");
  assert.equal(cardLast4SearchTerm("۴۲۴۲"), "4242");
  // DonationDetailsDialog shows the stored suffix as "•••• 4242"; pasting that should still match.
  assert.equal(cardLast4SearchTerm("•••• 4242"), "4242");
  assert.equal(cardLast4SearchTerm("**** 4242"), "4242");
  assert.equal(cardLast4SearchTerm("٤٢٤"), null, "still too short once normalized");
});

test("a phone is found however it is typed", async () => {
  const { phoneSearchTerms } = await import("../../lib/dashboard/donation-search");
  assert.deepEqual(phoneSearchTerms("+60193806479"), ["60193806479"]);
  assert.deepEqual(phoneSearchTerms("+60 19 380-6479"), ["60193806479"]);
  assert.deepEqual(phoneSearchTerms("0090 532 123 45 67"), ["00905321234567", "905321234567"]);
  assert.deepEqual(phoneSearchTerms("0532 123 45 67"), ["05321234567", "5321234567"]);
  assert.deepEqual(phoneSearchTerms("٠٥٣٢١٢٣٤٥٦٧"), ["05321234567", "5321234567"]);
  assert.deepEqual(phoneSearchTerms("1234"), [], "too short to be a phone");
  assert.deepEqual(phoneSearchTerms("ahmed2020"), [], "letters mean a name or an email");
  const where = userWhereForDonorSearch("+60 19 380 6479") as { OR: unknown[] };
  assert.deepEqual(where.OR.at(-1), { phone: { contains: "60193806479" } });
  assert.equal((userWhereForDonorSearch("sample donor") as { OR: unknown[] }).OR.length, 3, "a name search is unchanged");
});
