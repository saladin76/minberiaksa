import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");

/**
 * The projects catalogue (`/bagislar`) used to load every published project
 * on first render (`listProjects(locale)`, no limit) and page through them
 * with a client-side `.slice()`  the whole catalogue sat in memory on every
 * visit no matter how far anyone scrolled. This is now real server-side
 * pagination: `listProjectsPage` returns one bounded page at a time, filter
 * counts come from a lightweight id/category index instead of full card
 * data, and the client fetches further pages from `/api/minbar/projects/page`
 * as the reader scrolls or switches categories. These tests pin the wiring
 * so a future edit can't silently drop a piece of it.
 */

test("listProjectsPage: bounded, two orderings, and a reusable category index", () => {
  const src = read("lib/minbar/projects.ts");
  assert.match(src, /export async function listProjectsPage\(/);
  // Category branch reuses the dashboard's own per-category ordering rather
  // than inventing a second sort  `listProjectsInCategory` already does this.
  assert.match(src, /orderProjectsInCategory\(rows, options\.categoryId\)/);
  // The "all" branch is bounded by limit/offset, not a full-table fetch.
  assert.match(src, /findPublishedCampaignRows\(locale, \{\s*limit: offset \+ limit \+ 1/);
  assert.match(src, /export async function listProjectCategoryIndex\(/);
  assert.match(src, /export type ProjectCategoryRef = \{ id: string; categories: Array<\{ id: string \}> \}/);
});

test("project-filters: counts come from the lightweight category index, not full project cards", () => {
  const src = read("lib/minbar/project-filters.ts");
  assert.match(src, /import type \{ ProjectCategoryRef \} from "\.\/projects"/);
  assert.match(src, /projects: readonly ProjectCategoryRef\[\]/);
  assert.doesNotMatch(src, /projects: readonly MinbarProject\[\]/);
});

test("GET /api/minbar/projects/page: bounded limit, optional category, cache header", () => {
  const src = read("app/api/minbar/projects/page/route.ts");
  assert.match(src, /listProjectsPage/);
  assert.match(src, /Math\.min\(24, Number\.parseInt\(params\.get\("limit"\)/);
  assert.match(src, /isObjectId\(categoryParam\)/);
  assert.match(src, /"Cache-Control": "public, s-maxage=60, stale-while-revalidate=300"/);
});

test("bagislar/page.tsx: first paint is one bounded page, not the whole catalogue", () => {
  const src = read("app/[locale]/bagislar/page.tsx");
  // PAGE_SIZE comes from a plain shared module, not a re-export of a "use
  // client" component's named export  the latter is not a value Next.js's
  // React Server Components build is guaranteed to pass through to a server
  // module, and silently resolving to undefined would clamp the server's
  // first page to one project instead of six.
  assert.match(src, /import \{ PAGE_SIZE \} from "@\/lib\/minbar\/project-page-size";/);
  assert.doesNotMatch(src, /import ProjectsPage, \{ PAGE_SIZE \}/);
  assert.match(src, /listProjectsPage\(locale, \{ limit: PAGE_SIZE \}\)/);
  assert.match(src, /listProjectCategoryIndex\(\)/);
  assert.match(src, /initialProjects=\{firstPage\.items\}/);
  assert.match(src, /initialHasMore=\{firstPage\.hasMore\}/);
  assert.match(src, /totalCount=\{categoryIndex\.length\}/);
  // The curated-slide fallback is also bounded, not a full-catalogue fetch.
  assert.match(src, /listProjects\(locale, 8\)/);
  assert.doesNotMatch(src, /listProjects\(locale\)[^,]/);
});

test("PAGE_SIZE lives in its own plain module, not re-exported from a client component", () => {
  const src = read("lib/minbar/project-page-size.ts");
  assert.match(src, /export const PAGE_SIZE = 6;/);
  assert.doesNotMatch(src, /^"use client";/m);
  assert.doesNotMatch(src, /^import "server-only";/m);
});

test("ProjectsPage: fetches further pages itself instead of slicing an in-memory array", () => {
  const src = read("components/minbar/projects/ProjectsPage.tsx");
  assert.match(src, /import \{ PAGE_SIZE \} from "@\/lib\/minbar\/project-page-size";/);
  assert.match(src, /totalCount: number/);
  assert.match(src, /axios\.get<\{ items: MinbarProject\[\]; hasMore: boolean \}>\("\/api\/minbar\/projects\/page"/);
  // Per-category results are cached client-side so flipping back to a filter
  // already visited this session is instant, not a re-fetch.
  assert.match(src, /pagesRef\.current\.set\(/);
  // No more client-side array slicing of a full in-memory project list.
  assert.doesNotMatch(src, /filtered\.slice\(0, limit\)/);
  assert.doesNotMatch(src, /projects: MinbarProject\[\];/);
  // requestId is bumped on every switch, including a cache hit: otherwise
  // switching back to an already-loaded category while another one is still
  // fetching leaves that older fetch's requestId matching the current one,
  // and it can still land afterward and overwrite the cached page just shown.
  assert.match(src, /const requestId = \+\+requestIdRef\.current;\s*\n\s*const cached = pagesRef\.current\.get\(key\);/);
  // Bumping requestId on a cache hit (above) means a still-in-flight fetch
  // from whatever was selected before this no longer matches
  // requestIdRef.current when it resolves, so its own `finally` block's
  // setLoading(false) becomes a no-op. Without an explicit reset here,
  // `loading` would stay stuck true and loadMore() would refuse to run.
  assert.match(src, /if \(cached\) \{\s*\n\s*setPage\(cached\);[\s\S]{0,500}setLoading\(false\);\s*\n\s*return;\s*\n\s*\}/);
});
