import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const src = fs.readFileSync("lib/communication/inbox-conversations.ts", "utf8");
const start = src.indexOf("export const toExtendedJson"), end = src.indexOf("const raw = ");
const toExtendedJson = new Function(`${src.slice(start, end).replace("export const toExtendedJson = (value: unknown): unknown =>", "const toExtendedJson = (value) =>")}; return toExtendedJson;`)() as (v: unknown) => unknown;
test("dates reach MongoDB as real dates, at any depth; other values unchanged", () => {
  const at = new Date("2026-11-20T13:27:39Z");
  assert.deepEqual(toExtendedJson({ update: "X", updates: [{ q: { _id: "a" }, u: { $set: { lastInboundAt: at, n: 1, s: "t", z: null } } }] }),
    { update: "X", updates: [{ q: { _id: "a" }, u: { $set: { lastInboundAt: { $date: "2026-11-20T13:27:39.000Z" }, n: 1, s: "t", z: null } } }] });
});
test("every raw command goes through the conversion", () => {
  assert.match(src, /const raw = \(cmd: Record<string, unknown>\) => prisma\.\$runCommandRaw\(toExtendedJson\(cmd\) as Prisma\.InputJsonObject\);/);
});

test("dates come back from MongoDB as dates too: the list has its times and its paging", () => {
  const a = src.indexOf("export const fromExtendedDate"), b = src.indexOf("const toConversation");
  const body = src.slice(a, b).replace("export const fromExtendedDate = (v: unknown): string | null =>", "const fromExtendedDate = (v) =>")
    .replace(/ as \{ \$date: unknown \}/g, "").replace(/ as \{ \$numberLong: unknown \}/g, "");
  const read = new Function(`${body}; return fromExtendedDate;`)() as (v: unknown) => string | null;
  assert.equal(read({ $date: "2026-11-20T13:27:39.000Z" }), "2026-11-20T13:27:39.000Z");
  assert.equal(read({ $date: { $numberLong: "1795181259000" } }), new Date(1795181259000).toISOString());
  assert.equal(read(new Date("2026-11-20T13:27:39Z")), "2026-11-20T13:27:39.000Z");
  assert.equal(read("2026-11-20T13:27:39Z"), "2026-11-20T13:27:39.000Z");
  for (const bad of [null, undefined, "", "not a date", {}, { $date: null }]) assert.equal(read(bad), null);
  assert.match(src, /const iso = fromExtendedDate;/);
  assert.match(src, /if \(before && !Number\.isNaN\(before\.getTime\(\)\)\) filter\.lastMessageAt = \{ \$lt: before \};/, "an unreadable cursor is ignored, not an error");
});
