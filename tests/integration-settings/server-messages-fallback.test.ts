import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { messagesFor } from "../../i18n/locale-messages";

/*
 * Production log: `Error: MISSING_MESSAGE: Navbar.profile (ur)`. The `ur` catalog
 * has 3 of the 30 Navbar keys; the client providers read the English-filled
 * catalog but next-intl's server request config loaded the raw per-locale JSON,
 * so every server getTranslations() call hit the gaps.
 */
test("next-intl's request config serves the normalized catalog, not the raw locale file", () => {
  const source = readFileSync("i18n/request.ts", "utf8");
  assert.match(source, /messages:\s*messagesFor\(locale\)/);
  assert.doesNotMatch(source, /import\(`\.\/messages\//, "the raw per-locale JSON has gaps");
});

test("a key missing from a locale falls back to English instead of throwing", () => {
  const raw = JSON.parse(readFileSync("i18n/messages/ur.json", "utf8")) as { Navbar?: Record<string, unknown> };
  assert.equal(raw.Navbar?.profile, undefined, "this guard assumes ur still lacks Navbar.profile; pick another gap if it is filled");
  const navbar = messagesFor("ur").Navbar as Record<string, unknown>;
  assert.equal(typeof navbar.profile, "string");
  assert.ok((navbar.profile as string).length > 0);
});

test("an unknown locale still resolves to a catalog", () => {
  assert.ok(Object.keys(messagesFor("xx")).length > 10);
});
