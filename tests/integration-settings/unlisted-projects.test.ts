import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NOT_UNLISTED } from "../../lib/campaign/soft-delete-filter";

const read = (path: string) => readFileSync(path, "utf8");

/**
 * The team writes projects for the Ramadan pages alone. They take donations
 * like any other, but listing them in the catalogue would crowd /bagislar
 * alongside the standing work, and `isActive: false` cannot do the job — that
 * hides a project everywhere, including from the pages that name it.
 *
 * The line that matters: this filter belongs where people BROWSE. Applied
 * where a project is looked up by name, it would drop a donor's basket line.
 */

test("the filter matches rows written before the field existed", () => {
  // Every campaign already in the database has `unlisted` unset, so a plain
  // `{ unlisted: false }` would have hidden the entire catalogue.
  assert.deepEqual(NOT_UNLISTED, { OR: [{ unlisted: false }, { unlisted: null }, { unlisted: { isSet: false } }] });
});

test("the catalogue and its filter counts leave these projects out", () => {
  const projects = read("lib/minbar/projects.ts");
  // The reader every browsing surface goes through.
  assert.match(projects, /\.\.\.\(options\.includeUnlisted \? \[\] : \[NOT_UNLISTED\]\),/);
  // And the per-category counts beside the chips, or a chip would promise
  // projects the page then does not show.
  assert.match(projects, /where: \{ AND: \[\{ isActive: true \}, NOT_SOFT_DELETED, NOT_UNLISTED\] \}/);
});

test("the basket and the checkout still find them, or a donor loses their line", () => {
  // Both resolve each row against this list by name. Filtering there would
  // leave the row unmatched: the donor pays and the campaign never sees it.
  assert.match(read("app/[locale]/cart/page.tsx"), /listProjects\(locale, undefined, \{ includeUnlisted: true \}\)/);
  assert.match(read("app/[locale]/checkout/page.tsx"), /listProjects\(locale, undefined, \{ includeUnlisted: true \}\)/);
});

test("both Ramadan pages find the projects written for them", () => {
  for (const page of ["app/[locale]/ramadan/page.tsx", "app/[locale]/ramadan-schedule/page.tsx"]) {
    assert.match(read(page), /const published = await listProjects\(locale, undefined, \{ includeUnlisted: true \}\);/, `${page} must see its own projects`);
  }
});

test("the cached reader tells the two lists apart", () => {
  // One cache serves both; without this key an early catalogue read would be
  // handed back to the Ramadan page with its projects missing, or worse, a
  // Ramadan read would seed the catalogue with them.
  assert.match(read("lib/minbar/projects.ts"), /const key = JSON\.stringify\(\[locale, options\.categoryId \?\? null, options\.limit \?\? null, options\.includeUnlisted === true\]\);/);
});

test("the team can set it, and the API both saves and returns it", () => {
  const route = read("app/api/campaigns/[id]/route.ts");
  // The update is a whitelist: a field left out of it is silently dropped.
  assert.match(route, /if \(body\.unlisted !== undefined\) updateData\.unlisted = Boolean\(body\.unlisted\);/);
  // And the settings form reads the campaign from here, so it must come back.
  assert.match(route, /unlisted: campaign\.unlisted \?\? false,/);
  assert.match(route, /^\s*unlisted: true,$/m, "and be selected, or it is never read");

  const form = read("app/(dashboard)/dashboard/campaigns/settings/[id]/page.tsx");
  assert.match(form, /name="unlisted"/);
  assert.match(form, /unlisted: Boolean\(campaign\.unlisted\),/);
  assert.match(form, /unlisted: values\.unlisted,/);
});

test("a category card does not count what the catalogue will not show", async () => {
  const { categoryProjectCounts } = await import("../../lib/campaign/category-project-counts");
  const rows = [
    { categoryIds: ["gaza"], isActive: true, isDeleted: false, unlisted: false },
    { categoryIds: ["gaza"], isActive: true, isDeleted: false, unlisted: null },   // written before the field
    { categoryIds: ["gaza"], isActive: true, isDeleted: false, unlisted: true },   // the team's Ramadan basket
  ];
  const db = { campaign: { findMany: async () => rows } } as unknown as Parameters<typeof categoryProjectCounts>[0];
  const counts = await categoryProjectCounts(db, ["gaza"]);
  // The dashboard asks the same counter and needs the whole truth: all three
  // are published, and an admin seeing "0" for a category holding projects
  // would think something had gone wrong.
  assert.equal(counts.get("gaza")!.published, 3);
  assert.equal(counts.get("gaza")!.total, 3);
  // What the public category page can actually show is two: a card promising
  // three would send people looking for one the catalogue never lists.
  assert.equal(counts.get("gaza")!.listed, 2);
  assert.match(read("app/api/categories/[id]/route.ts"), /campaignCount: counts\?\.listed,/);
  // Every public surface reads `listed`; the dashboard routes keep `published`.
  assert.match(read("lib/minbar/categories.ts"), /projectCount: counts\.get\(row\.id\)\?\.listed \?\? 0,/);
  for (const dashboardRoute of ["app/api/categories/route.ts", "app/api/categories/detailed/route.ts"]) {
    assert.match(read(dashboardRoute), /campaignCount: counts\?\.get\(cat\.id\)\?\.published,/);
  }
});

test("pages that pick projects by name still find them", () => {
  // The gift page resolves an admin's explicit choice by id, exactly as the
  // Ramadan pages do; filtering there would silently drop a project the admin
  // had chosen on purpose.
  assert.match(read("app/[locale]/gift/page.tsx"), /listProjects\(locale, undefined, \{ includeUnlisted: true \}\)/);
  // A super-category block lists only the ids it links, so the same holds.
  assert.match(read("lib/minbar/super-category.ts"), /linked\.has\("CAMPAIGN"\) \? listProjects\(locale, undefined, \{ includeUnlisted: true \}\)/);
});

test("the recurring page browses on AUTO and resolves on a hand-picked list", () => {
  // On AUTO it shows whatever the catalogue holds, so a project written for a
  // page of its own must not appear there; on a hand-picked list the admin
  // named each one.
  const src = read("app/[locale]/recurring-donation/page.tsx");
  assert.match(src, /includeUnlisted: settings\.projectMode !== "AUTO"/);
  // And the settings decide, so they are read first rather than in parallel.
  assert.match(src, /const settings = await publicRecurringPageSettings\(\);/);
  assert.match(read("lib/minbar/recurring-page-settings.ts"), /if \(settings\.projectMode === "AUTO"\) return published;/);
});

test("the field is optional in the schema, so existing rows stay valid", () => {
  const schema = read("prisma/schema.prisma");
  assert.match(schema, /unlisted\s+Boolean\?\s+@default\(false\)/);
});
