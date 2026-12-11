import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/**
 * `ProjectSlide.href` (what the dashboard editor picks as each hero slide's
 * destination, `lib/minbar/projects.ts` → `listSlides` → `buttonLink`) was
 * computed server-side in `app/[locale]/bagislar/page.tsx` but never actually
 * read anywhere in `ProjectsHero.tsx`  every slide was unconditionally
 * unclickable. Fixed with a stretched-link overlay rather than turning the
 * per-slide element itself into an `<a>`, because `styles/minbar/minbar.css`
 * targets the exact chain `.proj-hero-stage > div[aria-hidden] > span[role="img"]`
 * (and `> div`, and `span[role="img"] + span`) at several breakpoints
 * (see public-ux-mobile-regression.test.ts): changing the per-slide element's
 * tag, or reparenting its children under an `<a>`, would have silently broken
 * those selectors for every slide that has a real link.
 */
const hero = fs.readFileSync("components/minbar/projects/ProjectsHero.tsx", "utf8");

test("a configured slide destination is a real, focusable link", () => {
  assert.match(hero, /import Link from "next\/link";/);
  assert.match(hero, /const linkable = Boolean\(slide\.href\) && slide\.href !== "#all";/);
  assert.match(hero, /linkable \? \(\s*<Link href=\{slide\.href\} aria-label=\{slide\.title\} tabIndex=\{i === index \? 0 : -1\}/);
});

test("the per-slide element is still a plain div, direct child of the stage, so the mobile CSS chain is untouched", () => {
  // Exactly what public-ux-mobile-regression.test.ts's "removes dead bands"
  // test already pins; restated here so a future refactor that breaks the
  // link wiring and the one that breaks the DOM shape fail independently,
  // each with a message that points at the right file.
  assert.doesNotMatch(hero, /<Link[^>]*>\s*\{slide\.image/, "the slide's image/gradient/text must not be reparented under the Link");
  assert.match(hero, /style=\{\{\s*position: "absolute",\s*inset: 0,\s*opacity: i === index \? 1 : 0,/);
});

test("an inactive (not-currently-shown) slide's link is not reachable by Tab", () => {
  assert.match(hero, /tabIndex=\{i === index \? 0 : -1\}/);
});

test("the dashboard's own 'no link set' placeholder never becomes a clickable slide", () => {
  // bagislar/page.tsx's literal fallback when the editor leaves a slide
  // unlinked (listSlides returns "" and the page falls back to "#all").
  const page = fs.readFileSync("app/[locale]/bagislar/page.tsx", "utf8");
  assert.match(page, /href: slide\.href \|\| "#all"/);
  assert.match(hero, /slide\.href !== "#all"/);
});
