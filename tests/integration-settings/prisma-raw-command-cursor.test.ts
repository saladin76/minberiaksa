import { test } from "node:test";
import assert from "node:assert/strict";
import { cursorBatch, drainCursor } from "../../lib/mongo-cursor";

test("cursorBatch reads firstBatch or nextBatch and the cursor id", () => {
  assert.deepEqual(cursorBatch({ cursor: { id: 0, firstBatch: [{ _id: "a" }] } }), { id: 0, rows: [{ _id: "a" }] });
  assert.deepEqual(cursorBatch({ cursor: { id: "77", nextBatch: [{ _id: "b" }] } }), { id: "77", rows: [{ _id: "b" }] });
  assert.deepEqual(cursorBatch({}), { id: null, rows: [] });
});

test("drainCursor pages through every getMore batch instead of stopping at the first", async () => {
  const calls: unknown[] = [];
  const runCommandRaw = async (command: unknown) => {
    calls.push(command);
    // Second batch id 0 ends the cursor; getMore must be called exactly once.
    return { cursor: { id: 0, nextBatch: [{ _id: "c" }, { _id: "d" }] } };
  };
  const firstReply = { cursor: { id: "42", firstBatch: [{ _id: "a" }, { _id: "b" }] } };
  const rows = await drainCursor(runCommandRaw, firstReply, "Donation");
  assert.deepEqual(
    rows.map((r) => r._id),
    ["a", "b", "c", "d"],
    "both the first batch and every getMore batch are included, not just the first",
  );
  assert.equal(calls.length, 1, "stops once the cursor id comes back 0, not one call per theoretical page");
});

test("drainCursor stops at maxDocs rather than looping forever on a never-ending cursor", async () => {
  let calls = 0;
  const runCommandRaw = async () => {
    calls++;
    return { cursor: { id: "1", nextBatch: [{ _id: `x${calls}` }] } }; // never reaches id 0
  };
  const firstReply = { cursor: { id: "1", firstBatch: [{ _id: "x0" }] } };
  const rows = await drainCursor(runCommandRaw, firstReply, "Donation", 3);
  assert.ok(rows.length <= 3, "the sanity cap bounds an unbounded scan instead of hanging");
});
