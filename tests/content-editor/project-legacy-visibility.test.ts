import { publicRichText } from "../../lib/content/public-rich-text";
import * as projectOrder from "../../lib/content-editor/project-order";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { RANKED_CAMPAIGNS, UNRANKED_CAMPAIGNS } from "../../lib/campaign/priority-filter";
import { CATEGORY_ACTIVE_OR_UNSET, NOT_SOFT_DELETED, NOT_UNLISTED } from "../../lib/campaign/soft-delete-filter";
import { mergeProjectPriorityGroups } from "../../lib/minbar/project-order";
import { selectProjectImages } from "../../lib/minbar/project-image-fallback";
import { selectProgrammeRelatedProjects } from "../../lib/minbar/project-filter-options";

type Row = Record<string, unknown>;
/** Model Prisma/Mongo's distinction between explicit null and an absent field. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "AND") return (condition as Row[]).every(item => matches(row, item));
    if (key === "OR") return (condition as Row[]).some(item => matches(row, item));
    if (key === "NOT") { const clause = condition as Row; return Object.keys(clause).every(field => field in row) && !matches(row, clause); }
    const present = key in row, value = row[key];
    if (condition === null) return present && value === null;
    if (condition && typeof condition === "object") {
      const rule = condition as Row;
      return (!("isSet" in rule) || present === rule.isSet) && (!("not" in rule) || present && value !== rule.not);
    }
    return present && value === condition;
  });
}
function fixture(restoration = false) {
  const make = (index: number, fields: Row) => ({ id: String(index).repeat(24), title: "Project " + index, description: "Copy", slug: "project-" + index, isActive: true, goalType: "OPEN", fundraisingMode: "AMOUNT", currentAmount: 15, targetAmount: 0, createdAt: new Date("2026-10-" + (10 + index)), images: [], translations: [], categories: [], _count: { donations: 1 }, ...fields });
  const rows = [make(1, { priority: 0, isDeleted: false }), make(2, { priority: null }), make(3, {}), make(4, { isActive: false }), make(5, { isDeleted: true })];
  if (restoration) rows[0].slug = "al-quds-home-restoration";
  const initial = structuredClone(rows), reads: Row[] = [];
  const db = { campaign: {
    count: async ({ where }: { where: Row }) => rows.filter(row => matches(row, where)).length,
    findUnique: async ({ where }: { where: { id: string } }) => rows.find(row => row.id === where.id),
    findMany: async (args: Row) => {
      reads.push(args);
      let result = rows.filter(row => matches(row, args.where as Row));
      const order = Array.isArray(args.orderBy) ? args.orderBy as Row[] : [args.orderBy as Row];
      result.sort((a, b) => { for (const rule of order) for (const [key, direction] of Object.entries(rule)) { const av = a[key as keyof typeof a], bv = b[key as keyof typeof b]; if (av !== bv) { const difference = av instanceof Date && bv instanceof Date ? av.getTime() - bv.getTime() : Number(av) - Number(bv); if (difference) return direction === "desc" ? -difference : difference; } } return 0; });
      const cursor = args.cursor as { id: string } | undefined;
      const start = cursor ? result.findIndex(row => row.id === cursor.id) + Number(args.skip || 0) : Number(args.skip || 0);
      result = result.slice(start);
      const categoryWhere = (args.select as { categories?: { where?: Row } } | undefined)?.categories?.where;
      if (categoryWhere) result = result.map(row => ({ ...row, categories: row.categories.filter(category => matches(category, categoryWhere)) }));
      return args.take ? result.slice(0, Number(args.take)) : result;
    },
  } };
  const deps: Record<string, unknown> = {
    "./ttl-memo": { memoTtl: (_name: string, _ttl: number, read: unknown) => read },
    "@/lib/content/public-rich-text": { publicRichText },
    "next/server": { NextResponse: { json: Response.json } }, "@prisma/client": {}, "@/lib/prisma": { prisma: db }, "server-only": {},
    "next-auth": {}, "../auth/[...nextauth]/options": {}, "@/lib/dashboard/api-auth": {}, "@/lib/audit-log": {}, "@/lib/dashboard/write-error-message": {}, "@/lib/campaign/admin-create-core": {}, "@/lib/campaign/admin-create": {},
    "@/lib/campaign/priority-filter": { RANKED_CAMPAIGNS, UNRANKED_CAMPAIGNS }, "@/lib/campaign/soft-delete-filter": { CATEGORY_ACTIVE_OR_UNSET, NOT_SOFT_DELETED, NOT_UNLISTED },
    "@/lib/campaign/include-inactive-query": { parseIncludeInactive: () => false },
    "@/lib/campaign/suggested-donations": { parseSuggestedDonations: () => ({ byCurrency: {} }), cardDonationAmounts: () => [] },
    "@/lib/campaign/suggested-team-support": { parseSuggestedTeamSupport: () => ({}) }, "@/lib/campaign/share-labels": { parseShareLabels: () => ({}) },
    "@/lib/campaign/campaign-modes": { FUNDRAISING_SHARES: "SHARES", computeCampaignProgressPercent: () => 0, normalizeFundraisingMode: () => "AMOUNT", normalizeGoalType: () => "OPEN", parseSuggestedShareCounts: () => ({}), showCampaignProgress: () => false },
    "@/lib/i18n/translation-fallback": { translationLocaleWhere: () => ({}), pickTranslation: () => null }, "@/lib/campaign/categories": { parseCategoryPriorities: () => ({}) },
    "@/lib/content-editor/public-preview": {}, "@/lib/content/video-platform": {}, "@/lib/slug": {}, "@/lib/dashboard/donation-usd-revenue": {}, "@/lib/campaign/project-seo": {},
    "@/lib/blog/rich-text": { contentToBlocks: (text: string) => [{ kind: "p", text }] }, "@/lib/minbar/recommended-frequency": { parseRecommendedFrequency: () => null }, "@/lib/minbar/project-order": { mergeProjectPriorityGroups }, "@/lib/content-editor/project-order": projectOrder,
    "@/lib/minbar/project-image-fallback": { selectProjectImages },
    "./project-filter-options": { selectProgrammeRelatedProjects },
    "./restoration-programme": { getRestorationProgrammeProjectIds: async () => [rows[3].id, rows[2].id, rows[0].id, rows[1].id, rows[2].id] },
  };
  function load<T>(file: string): T { const loaded = { exports: {} }; const source = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText; new vm.Script(source).runInNewContext({ module: loaded, exports: loaded.exports, console, require: (name: string) => { if (!(name in deps)) throw new Error(name); return deps[name]; } }); return loaded.exports as T; }
  const api = load<{ GET: (request: { nextUrl: URL }) => Promise<Response> }>("app/api/campaigns/route.ts");
  type Project = { id: string; slug: string; baseSlug?: string };
  const cms = load<{ listProjects: (locale: string, limit?: number, options?: { includeUnlisted?: boolean }) => Promise<Project[]>; listRelatedProjects: (project: Project, locale: string) => Promise<Project[]> }>("lib/minbar/projects.ts");
  return { rows, initial, reads, get: async (query: string) => (await api.GET({ nextUrl: new URL("https://fixture.test/?" + query) })).json(), cms };
}
test("public project pages include legacy unset priority across offset and cursor pagination without publishing inactive or deleted projects", async () => {
  const h = fixture(), expected = [h.rows[0].id, h.rows[2].id, h.rows[1].id];
  const first = await h.get("page=1&limit=2"), second = await h.get("page=2&limit=2");
  assert.equal(first.total, 3); assert.deepEqual([...first.items, ...second.items].map(row => row.id), expected);
  const ids: string[] = []; let cursor = "";
  do { const page = await h.get("limit=1" + (cursor ? "&cursor=" + cursor : "")); ids.push(...page.items.map((row: { id: string }) => row.id)); cursor = page.nextCursor || ""; } while (cursor && ids.length < 10);
  assert.deepEqual(ids, expected); assert.deepEqual(h.rows, h.initial);
});
test("the established restoration donation page uses the CMS selection in order without itself or unpublished projects", async () => {
  const h = fixture(true), projects = await h.cms.listProjects("ar");
  assert.equal(projects[0].baseSlug, "al-quds-home-restoration");
  const cards = await h.cms.listRelatedProjects(projects[0], "ar");
  assert.deepEqual(cards.map(row => row.id), [h.rows[2].id, h.rows[1].id]);
  assert.deepEqual(h.rows, h.initial);
});
test("CMS project cards include missing-priority rows while explicit zero remains ranked", async () => {
  const h = fixture();
  assert.deepEqual((await h.cms.listProjects("ar")).map(row => row.id), [h.rows[0].id, h.rows[2].id, h.rows[1].id]);
  assert.deepEqual((await h.cms.listProjects("ar", 2)).map(row => row.id), [h.rows[0].id, h.rows[2].id]);
  const ranked = await h.get("hasPriority=true&page=1"); assert.deepEqual(ranked.items.map((row: { id: string }) => row.id), [h.rows[0].id]);
  assert.deepEqual(h.rows, h.initial);
});

test("archived category badges disappear while their shared project and legacy active categories remain public", async () => {
  const h = fixture();
  Object.assign(h.rows[0], { categories: [
    { id: "archived", name: "Archived", slug: "archived", isActive: false, translations: [] },
    { id: "active", name: "Active", slug: "active", isActive: true, translations: [] },
    { id: "legacy-null", name: "Legacy null", slug: "legacy-null", isActive: null, translations: [] },
    { id: "legacy-unset", name: "Legacy unset", slug: "legacy-unset", translations: [] },
  ] });
  const before = structuredClone(h.rows);
  const projects = await h.cms.listProjects("ar");
  const project = projects.find(row => row.id === h.rows[0].id) as unknown as { categories: { id: string }[]; region: string; raised: number };
  assert.deepEqual(project.categories.map(row => row.id), ["active", "legacy-null", "legacy-unset"]);
  assert.equal(project.region, "active");
  assert.equal(project.raised, 15);
  assert.deepEqual(h.rows, before);
});

test("a project written for a page of its own is kept out of the catalogue, and still found by name", async () => {
  const h = fixture();
  // The team's Ramadan basket: active, donatable, and not for the catalogue.
  h.rows.push({ ...h.rows[2], id: "6".repeat(24), title: "Ramadan basket", slug: "ramadan-basket", unlisted: true } as (typeof h.rows)[number]);

  const browsed = (await h.cms.listProjects("ar")).map(row => row.id);
  assert.ok(!browsed.includes("6".repeat(24)), "the catalogue must not list it");
  // Everything else is untouched: this is a filter, not a reordering.
  assert.deepEqual(browsed, [h.rows[0].id, h.rows[2].id, h.rows[1].id]);

  // The basket, the checkout and the Ramadan pages look a project up by name.
  const byName = (await h.cms.listProjects("ar", undefined, { includeUnlisted: true })).map(row => row.id);
  assert.ok(byName.includes("6".repeat(24)), "a row naming it would otherwise be lost at checkout");
  assert.equal(byName.length, browsed.length + 1);
});

test("every project already in the database stays in the catalogue", async () => {
  // They all have the field unset, so a filter written as `unlisted: false`
  // would have emptied the catalogue on deploy.
  const h = fixture();
  assert.ok(h.rows.every(row => !("unlisted" in row)), "the fixture must mirror rows written before the field");
  assert.deepEqual((await h.cms.listProjects("ar")).map(row => row.id), [h.rows[0].id, h.rows[2].id, h.rows[1].id]);
});
