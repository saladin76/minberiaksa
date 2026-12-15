import test from "node:test";
import assert from "node:assert/strict";
import { memoTtl, clearTtlMemos } from "../../lib/minbar/ttl-memo";

test("memoTtl reads fresh outside production and shares one read inside it", async () => {
  const env = process.env as Record<string, string | undefined>;
  const before = env.NODE_ENV;
  let calls = 0;
  const read = memoTtl("t", 60_000, async (n: number) => { calls++; return n * 2; });
  env.NODE_ENV = "test";
  await read(1); await read(1);
  assert.equal(calls, 2);
  env.NODE_ENV = "production";
  clearTtlMemos();
  assert.deepEqual(await Promise.all([read(2), read(2), read(2)]), [4, 4, 4]);
  assert.equal(calls, 3);
  await read(3);
  assert.equal(calls, 4);
  env.NODE_ENV = before;
});

test("a failed read is never served from the cache", async () => {
  const env = process.env as Record<string, string | undefined>;
  const before = env.NODE_ENV;
  env.NODE_ENV = "production";
  clearTtlMemos();
  let calls = 0;
  const read = memoTtl("f", 60_000, async () => { calls++; if (calls === 1) throw new Error("db down"); return "ok"; });
  await assert.rejects(read());
  assert.equal(await read(), "ok");
  env.NODE_ENV = before;
});

test("the dashboard filter registry reads fresh while the public page uses the cached rows", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("lib/minbar/project-filters.ts", "utf8");
  assert.match(src, /readProjectFilterRegistry\([^)]*\) \{\s*return buildFilterRegistry\(locale, projects, await readFilterRows\(locale, database\)\)/);
  assert.match(src, /listProjectFilters\([^)]*\) \{ return buildFilterRegistry\(locale, projects, await cachedFilterRows\(locale\)\)/);
});
