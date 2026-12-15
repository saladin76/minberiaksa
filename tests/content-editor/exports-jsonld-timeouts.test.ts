import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { csvCell, csvCellMinimal, neutraliseFormula } from "../../lib/csv-safe";
import { jsonLdString } from "../../lib/seo/json-ld";

test("spreadsheet formulas in text cells are neutralised, numbers are not", () => {
  for (const attack of ["=HYPERLINK(\"http://x\")", "+1+1", "-2+3", "@SUM(A1)", "\t=1", "\r=1"]) {
    assert.ok(neutraliseFormula(attack).startsWith("'"), attack);
  }
  assert.equal(neutraliseFormula("-12.5"), "-12.5");
  assert.equal(neutraliseFormula("42"), "42");
  assert.equal(neutraliseFormula("Ahmad"), "Ahmad");
  assert.equal(csvCell(-5), '"-5"');
  assert.equal(csvCell("=cmd|' /C calc'!A0"), `"'=cmd|' /C calc'!A0"`);
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell(null), '""');
});

test("minimal quoting only quotes cells that need it and still neutralises formulas", () => {
  assert.equal(csvCellMinimal("plain"), "plain");
  assert.equal(csvCellMinimal("a,b"), '"a,b"');
  assert.equal(csvCellMinimal("=1+1"), "'=1+1");
  assert.equal(csvCellMinimal(7), "7");
});

test("JSON-LD cannot close its own script element", () => {
  const out = jsonLdString({ name: "</script><script>alert(1)</script>", amp: "a&b", sep: "x\u2028y" });
  assert.ok(!out.includes("</script>") && !out.includes("<"));
  assert.ok(!out.includes(">") && !out.includes("\u2028"));
  assert.deepEqual(JSON.parse(out), { name: "</script><script>alert(1)</script>", amp: "a&b", sep: "x\u2028y" });
});

test("every structured-data script goes through the escaper", () => {
  for (const f of ["app/[locale]/blog/[postId]/page.tsx", "app/[locale]/page.tsx", "app/[locale]/pay-zakat-to-palestine/page.tsx", "app/[locale]/bagislar/[slug]/page.tsx", "app/[locale]/msharya-alqds-alwqfy/page.tsx", "components/content/EditorialFaq.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /jsonLdString\(/, f);
    assert.doesNotMatch(src, /__html:\s*JSON\.stringify/, f);
  }
});

test("exports use the shared safe cell and the bank-transfer export needs reportsExport", () => {
  for (const name of ["platform-metrics", "conversion-value-audit", "site-vs-platform", "action-items", "budget-recommendations", "campaign-links"]) {
    assert.match(readFileSync(`app/api/admin/marketing-intelligence/${name}/export/route.ts`, "utf8"), /csv-safe/, name);
  }
  assert.match(readFileSync("app/api/admin/ai/concierge/conversations/route.ts", "utf8"), /csvCellMinimal/);
  assert.match(readFileSync("app/api/admin/bank-transfers/export/route.ts", "utf8"), /requireAdminOrDashboardPermission\(session, "reportsExport"\)/);
});

test("payment, ad-platform and messaging provider calls have timeouts", () => {
  for (const f of ["lib/paypal.ts", "lib/tracking/meta-capi.ts", "lib/tracking/donation-conversion-server.ts", "lib/communication/providers/meta-whatsapp/graph.ts", "lib/communication/providers/meta-whatsapp/templates.ts", "lib/marketing/sync/meta.ts", "lib/exchange/rates-service.ts"]) {
    assert.match(readFileSync(f, "utf8"), /AbortSignal\.timeout\(/, f);
  }
  assert.equal((readFileSync("lib/paypal.ts", "utf8").match(/AbortSignal\.timeout\(PAYPAL_TIMEOUT_MS\)/g) ?? []).length, 2);
});
