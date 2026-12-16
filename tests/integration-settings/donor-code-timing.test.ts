import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// /api/auth/donor-code had 7.4 s outliers nobody could attribute. Step timings are logged
// without any contact, code or id so the slow step (throttle, DB, template catalogue, provider) shows up.
test("donor login logs step timings without personal data", () => {
  const delivery = fs.readFileSync("lib/auth/donor-login-delivery.ts", "utf8");
  const service = fs.readFileSync("lib/auth/donor-login-service.ts", "utf8");
  for (const src of [delivery, service]) {
    const lines = src.split("\n").filter((l) => l.includes("[donor-code-timing]"));
    assert.ok(lines.length > 0);
    for (const l of lines) assert.doesNotMatch(l, /input\.contact|\bcode\b\}|\$\{id\}|ticket/);
  }
  assert.match(delivery, /template-catalog/);
  assert.match(delivery, /provider-send/);
});
