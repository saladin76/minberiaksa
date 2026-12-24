import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");
const hero = () => read("components/minbar/home/TopSections.tsx");
const css = () => read("styles/minbar/minbar.css");

/**
 * The headline band on the Arabic homepage was the most-tapped thing on the
 * page and did nothing. Clarity's mobile heat map over 2,868 views put its
 * hottest area on "في خدمة القدس وأهلها المرابطين" and the gold line under it,
 * while the donate button below drew 44 clicks (3.37%). The band already read
 * as a link — gold text, a gold mark beneath it, an arrow before it — and was
 * plain <h1> and <p>, every child cursor:auto and inside no anchor.
 *
 * It now leads to the projects page. These tests pin the three things that
 * would quietly undo it: that the band is a link, that nothing interactive is
 * trapped inside it, and that it still looks exactly as it did.
 */

test("the headline band is one link to the projects page", () => {
  const src = hero();
  assert.match(src, /<Link href=\{miaPath\("projects", locale\)\} className="mia-hero-copy-link">/);
  const start = src.indexOf('className="mia-hero-copy-link">');
  const end = src.indexOf("</Link>", start);
  assert.ok(start > 0 && end > start, "the band link is gone");
  const band = src.slice(start, end);
  // Both halves of the band, or the taps that miss the heading still die.
  assert.match(band, /<h1 className=\{`mia-hero-h1/);
  assert.match(band, /className="mia-hero-sub"/);
});

test("nothing interactive is trapped inside the band", () => {
  const src = hero();
  const start = src.indexOf('className="mia-hero-copy-link">');
  const band = src.slice(start + 'className="mia-hero-copy-link">'.length, src.indexOf("</Link>", start));
  // A button or a second link inside an anchor is invalid and makes the inner
  // control unreachable for a keyboard.
  assert.doesNotMatch(band, /<Button|<button|<Link|<a\b/);
  // The donate and zakat buttons stay outside it, and so does the lead text.
  assert.ok(src.indexOf("mia-hero-actions mia-hero-actions--desktop") > src.indexOf("</Link>", start));
  assert.ok(src.indexOf('className="mia-hero-lead"') > src.indexOf("</Link>", start));
});

test("the band looks exactly as it did", () => {
  const styles = css();
  // Inheriting colour and dropping the underline is the whole point: an
  // underline or a link colour here would shout louder than the donate button
  // sitting right under it, which is the thing people are meant to press.
  assert.match(styles, /\.mia-scope \.mia-hero-copy-link \{ display: block; color: inherit; text-decoration: none; \}/);
  // A keyboard user still has to be able to see where they are.
  assert.match(styles, /\.mia-scope \.mia-hero-copy-link:focus-visible \{ outline: 3px solid/);
  // The gold line and its mark are untouched, since they are the affordance
  // that made people tap in the first place.
  assert.match(styles, /\.mia-scope \.mia-hero-sub \{ display: flex;[^}]*color: var\(--gold-2\)/);
  assert.match(styles, /\.mia-scope \.mia-hero-sub-mark \{ position: relative;/);
});

test("the heading is still a heading", () => {
  const src = hero();
  // Wrapping must not collapse the document outline: the H1 keeps its own
  // element inside the link, and the supporting line stays a separate <p>
  // rather than being folded into the heading, which an earlier audit fixed.
  assert.match(src, /<h1 className=\{`mia-hero-h1\$\{locale === "ar" \? " mia-hero-h1--ar" : ""\}`\}>/);
  assert.match(src, /<p className="mia-hero-sub" style=\{\{ margin: 0 \}\}>/);
  assert.match(src, /<span aria-hidden="true" className="mia-hero-sub-mark" \/>/);
});
