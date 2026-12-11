import assert from "node:assert/strict";
import test from "node:test";
import { tokenizePreviewBody } from "../../lib/communication/whatsapp-preview-tokens";

/**
 * Task #29(b): the saved-template preview sheet (WhatsappTemplatePreviewDialog /
 * WhatsappTemplatePreview) used to show raw "{{donor_name}}"-style placeholders in the WhatsApp
 * bubble even though the template already has a saved sample value for that key  the same
 * catalog the live editor preview (/api/templates/whatsapp/preview) substitutes from. This pure
 * tokenizer is what the component now renders from, so the substitution logic is covered without
 * needing a React/DOM test environment.
 */

test("a placeholder with a saved example value is substituted with that sample text", () => {
  const tokens = tokenizePreviewBody("مرحبًا {{donor_name}}، شكرًا لك", [
    { key: "donor_name", exampleValue: "محمد" },
  ]);
  assert.deepEqual(tokens, [
    { kind: "text", value: "مرحبًا " },
    { kind: "variable", token: "{{donor_name}}", key: "donor_name", sample: "محمد" },
    { kind: "text", value: "، شكرًا لك" },
  ]);
});

test("a placeholder with no saved example falls back to showing the raw token", () => {
  const tokens = tokenizePreviewBody("Hi {{donor_name}}", []);
  assert.deepEqual(tokens, [
    { kind: "text", value: "Hi " },
    { kind: "variable", token: "{{donor_name}}", key: "donor_name", sample: null },
  ]);
});

test("an example value that is only whitespace is treated as missing, not substituted", () => {
  const tokens = tokenizePreviewBody("Hi {{donor_name}}", [{ key: "donor_name", exampleValue: "   " }]);
  assert.deepEqual(tokens[1], { kind: "variable", token: "{{donor_name}}", key: "donor_name", sample: null });
});

test("positional placeholders ({{1}}) are matched by their numeric key the same way", () => {
  const tokens = tokenizePreviewBody("Amount: {{1}} {{2}}", [
    { key: "1", exampleValue: "100" },
    { key: "2", exampleValue: "USD" },
  ]);
  assert.deepEqual(tokens, [
    { kind: "text", value: "Amount: " },
    { kind: "variable", token: "{{1}}", key: "1", sample: "100" },
    { kind: "text", value: " " },
    { kind: "variable", token: "{{2}}", key: "2", sample: "USD" },
  ]);
});

test("a body with no placeholders at all returns a single text token", () => {
  assert.deepEqual(tokenizePreviewBody("Plain text, no variables.", []), [
    { kind: "text", value: "Plain text, no variables." },
  ]);
});

test("multiple occurrences of the same key each resolve independently", () => {
  const tokens = tokenizePreviewBody("{{name}} and {{name}} again", [{ key: "name", exampleValue: "Ali" }]);
  assert.equal(tokens.filter((t) => t.kind === "variable").length, 2);
  assert.ok(tokens.every((t) => t.kind !== "variable" || t.sample === "Ali"));
});

test("an unrelated variable in the list for a key not present in the body is simply unused", () => {
  const tokens = tokenizePreviewBody("No placeholders here", [{ key: "donor_name", exampleValue: "محمد" }]);
  assert.deepEqual(tokens, [{ kind: "text", value: "No placeholders here" }]);
});
