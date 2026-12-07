import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const api = readFileSync("app/api/admin/audit-logs/route.ts", "utf8");
const page = readFileSync("app/(dashboard)/dashboard/logs/page.tsx", "utf8");

test("the log opens on the team, and the donors tab includes what donors do on the site", () => {
  assert.match(page, /useState<StreamMode>\("TEAM"\)/);
  assert.match(api, /if \(stream === "DONOR"\) where\.stream = \{ in: \["DONOR", "SITE"\] \};/);
  assert.match(api, /actorRole: \{ not: "SYSTEM" \}/, "automated rows stay out");
});

test("search runs in the database, by name or description", () => {
  assert.match(api, /where\.OR = \[\{ actorName: \{ contains: q, mode: "insensitive" \} \}, \{ messageAr:/);
  assert.match(page, /\.\.\.\(userFilter\.trim\(\) \? \{ q: userFilter\.trim\(\) \} : \{\}\)/);
  assert.doesNotMatch(page, /logs\.filter\(/);
});

test("a row leads to its donation and its donor, in Istanbul time, and the view can be exported", () => {
  assert.match(page, /data-open-donation/);
  assert.match(page, /data-open-donor onClick=\{\(\) => void openUserProfile\(row\.actorId!\)\}/);
  assert.match(page, /timeZone: "Europe\/Istanbul"/);
  assert.match(page, /data-export-csv/);
  assert.match(api, /searchParams\.get\("format"\) === "csv"/);
  assert.match(api, /take: 5000/);
  assert.match(api, /\^\[=\+\\-@\\t\\r\]/, "cells cannot be read as formulas");
  assert.doesNotMatch(api.slice(api.indexOf('=== "csv"'), api.indexOf("const [items, total]")), /metadata|actorId|entityId/, "no private fields in the file");
});
