import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");

/**
 * A category chip on `/bagislar` used to filter the grid in place. The address
 * bar never moved, so "Gaza" and "Jerusalem" and the whole catalogue all sat
 * at the same URL: nobody could link to a category, share one, or come back to
 * one, and a search engine saw a single page where there are several. Each
 * category already has a landing page of its own, with its own hero, wording,
 * FAQ and SEO, so the chips now go there.
 *
 * These tests pin the three things that are easy to undo by accident: that the
 * chips are links, that they point at the canonical address rather than the id
 * (which only redirects), and that "all" stays a button.
 */

test("category chips are links to the category's own page", () => {
  const src = read("components/minbar/projects/ProjectsPage.tsx");
  assert.match(src, /const categoryHref = \(c: ProjectFilterOption\)/);
  // The chip renders as a Link when it has a destination, and keeps the same
  // class, so the bar looks exactly as it did.
  assert.match(src, /href \? \(\s*<Link key=\{c\.key\} href=\{href\} prefetch=\{false\} data-filter-key=\{c\.key\} className=\{className\}/);
});

test("chips point at the canonical slug address, not the id", () => {
  const src = read("components/minbar/projects/ProjectsPage.tsx");
  // `/<locale>/category/<slug>`  the same string the category page builds
  // when it redirects an id to its slug, so a chip costs no extra round trip.
  assert.match(src, /`\/\$\{locale\}\/category\/\$\{encodeURIComponent\(c\.slug\)\}`/);
  // The id form is what the chip must NOT use: that address only redirects.
  assert.doesNotMatch(src, /\/category\/\$\{encodeURIComponent\(c\.id\)\}/);
});

test('"all" and campaign chips are not turned into category links', () => {
  const src = read("components/minbar/projects/ProjectsPage.tsx");
  // "all" has no page of its own; it must stay the in-place filter button, or
  // the catalogue loses its way back to the full grid.
  assert.match(src, /c\.key === ALL_KEY \|\| c\.kind !== "category" \? undefined/);
  // The button branch still carries the pressed state and the click handler.
  assert.match(src, /aria-pressed=\{category === c\.key\}/);
  assert.match(src, /onClick=\{\(\) => selectCategory\(c\.key\)\}/);
});

test("the category page is still the one place that resolves a category address", () => {
  const src = read("app/[locale]/category/[id]/page.tsx");
  // A template-bound category (al-aqsa, zakat) lives at its own route, and the
  // page redirects there. The chip deliberately does not duplicate that rule,
  // so this redirect has to stay.
  assert.match(src, /if \(template\) redirect\(/);
  // And an id or an out-of-date slug still resolves to the canonical one.
  assert.match(src, /redirect\(withIncomingQuery\(`\/\$\{locale\}\/category\/\$\{encodeURIComponent\(canonical\)\}`, query\)\)/);
});
