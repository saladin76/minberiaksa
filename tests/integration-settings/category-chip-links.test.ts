import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");

/**
 * A category chip on `/bagislar` filters the catalogue in place. It briefly
 * went the other way — each chip became a link to the category's own landing
 * page — and that was wrong for the people using it: picking "Gaza" threw away
 * a list the browser already had and loaded a new page to show a subset of it.
 *
 * The complaint that undid it was exactly that: stay on this page, change only
 * the address. So the chip filters, and the address bar is rewritten without
 * navigating, which keeps what the links were for — a category can be shared,
 * reopened and stepped back through — at no cost to the visitor.
 *
 * These tests pin the parts that are easy to undo by accident: that no chip is
 * a link, that the address is rewritten rather than navigated to, and that the
 * address is read back on arrival and on Back.
 */

test("a category chip filters in place and is never a link", () => {
  const src = read("components/minbar/projects/ProjectsPage.tsx");
  // One button branch, no ternary on a destination: every chip is a button.
  assert.match(src, /const filterButton = \(c: ProjectFilterOption, className: string\) => \(\s*<button/);
  assert.match(src, /onClick=\{\(\) => chooseCategory\(c\)\}/);
  assert.match(src, /aria-pressed=\{category === c\.key\}/);
  // The link form, and the helper that built its address, are both gone.
  assert.doesNotMatch(src, /categoryHref/);
  assert.doesNotMatch(src, /`\/\$\{locale\}\/category\/\$\{encodeURIComponent\(c\.slug\)\}`/);
});

test("choosing a category rewrites the address instead of navigating to it", () => {
  const src = read("components/minbar/projects/ProjectsPage.tsx");
  // pushState, not a Link or router.push: those would fetch this same route
  // again and rebuild a list that is already on screen.
  assert.match(src, /window\.history\.pushState\(null, "", url\.pathname \+ url\.search\)/);
  assert.doesNotMatch(src, /router\.push\([^)]*category/);
  // The chosen category rides in the query; "all" and the non-category chips
  // clear it, so the full grid has one address rather than a stale filter.
  assert.match(src, /const CATEGORY_PARAM = "category"/);
  assert.match(src, /url\.searchParams\.set\(CATEGORY_PARAM, slug\)/);
  assert.match(src, /url\.searchParams\.delete\(CATEGORY_PARAM\)/);
  assert.match(src, /writeCategoryToUrl\(c\.key === ALL_KEY \|\| c\.kind !== "category" \? null : c\.slug\)/);
});

test("the address is read back on arrival and on Back", () => {
  const src = read("components/minbar/projects/ProjectsPage.tsx");
  // A shared link must open on its category rather than the full grid.
  assert.match(src, /new URLSearchParams\(window\.location\.search\)\.get\(CATEGORY_PARAM\)/);
  assert.match(src, /option\.kind === "category" && option\.slug === slug/);
  // An unknown or removed slug falls back to the whole catalogue, not an empty
  // grid under a chip nobody can see is selected.
  assert.match(src, /\?\.key \?\? ALL_KEY/);
  // Nothing else keeps the list in step with an address written by pushState.
  assert.match(src, /window\.addEventListener\("popstate", onPop\)/);
  assert.match(src, /window\.removeEventListener\("popstate", onPop\)/);
});

test("every way back to the full grid clears the address too", () => {
  const src = read("components/minbar/projects/ProjectsPage.tsx");
  // The empty-result reset used to clear the list and leave the category in
  // the bar, so a reload or a shared link reopened the empty view.
  assert.match(src, /const showEverything = \(\) => \{ selectCategory\(ALL_KEY\); writeCategoryToUrl\(null\); \}/);
  assert.match(src, /<NoResults onReset=\{showEverything\} \/>/);
  assert.doesNotMatch(src, /onReset=\{\(\) => selectCategory\(ALL_KEY\)\}/);
});

test("an address carrying the older hash deep link lands on the same view", () => {
  const src = read("components/minbar/projects/ProjectsPage.tsx");
  // Both forms are read in one place, so Back onto a hash address selects the
  // category it names instead of silently falling to the whole catalogue.
  assert.match(src, /const filterKeyFromUrl = useCallback/);
  assert.match(src, /const match = hashMatch\(\);\s*\n\s*return match && !match\.href \? match\.key : ALL_KEY/);
  assert.match(src, /const onPop = \(\) => \{ selectCategory\(filterKeyFromUrl\(\)\); \}/);
  // A hash belonging to a page of its own still redirects on arrival, and must
  // not redirect on Back: that would throw the visitor forward again.
  assert.match(src, /if \(match\?\.href\) \{/);
  // Once a chip has written the address, the stale hash goes with it.
  assert.match(src, /url\.hash = "";/);
});

test("the category page is still the one place that resolves a category address", () => {
  const src = read("app/[locale]/category/[id]/page.tsx");
  // The pages still exist and are still reachable on their own; the chips just
  // are not the way in. A template-bound category (al-aqsa, zakat) lives at its
  // own route, and the page redirects there.
  assert.match(src, /if \(template\) redirect\(/);
  // And an id or an out-of-date slug still resolves to the canonical one.
  assert.match(src, /redirect\(withIncomingQuery\(`\/\$\{locale\}\/category\/\$\{encodeURIComponent\(canonical\)\}`, query\)\)/);
});
