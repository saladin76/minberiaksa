import type { Prisma } from "@prisma/client";

/**
 * The cursor id and documents of a raw `find`/`aggregate`/`getMore` reply (`cursor.firstBatch` or
 * `cursor.nextBatch`, whichever is present). A non-zero id means more batches are waiting on the
 * server; id 0 means the cursor is exhausted.
 *
 * Kept free of `prisma`/`server-only` (unlike `lib/prisma-raw-command.ts`, which re-exports this)
 * so it can be imported directly by a plain `node:test` file.
 */
export function cursorBatch(reply: unknown): { id: string | number | null; rows: Record<string, unknown>[] } {
  const cursor = (reply as { cursor?: unknown } | null)?.cursor as
    | { id?: unknown; firstBatch?: unknown; nextBatch?: unknown }
    | null
    | undefined;
  const batch = cursor?.firstBatch ?? cursor?.nextBatch;
  const rows = Array.isArray(batch)
    ? batch.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null && !Array.isArray(row))
    : [];
  const id = cursor?.id;
  return { id: typeof id === "string" || typeof id === "number" ? id : null, rows };
}

/**
 * Pages through every batch of a raw `find`/`aggregate` cursor via `getMore`, so a result set bigger
 * than one batch is never silently truncated (vercel[bot] review, 2026-12-14: a fixed `limit` still
 * drops anything past it). `collection` must match the command's own target collection. `maxDocs` is
 * a sanity cap, not a page size — it only guards against an unbounded scan if a filter turns out
 * broader than expected.
 */
export async function drainCursor(
  runCommandRaw: (command: Prisma.InputJsonObject) => Promise<unknown>,
  firstReply: unknown,
  collection: string,
  maxDocs = 20_000,
): Promise<Record<string, unknown>[]> {
  const first = cursorBatch(firstReply);
  let id = first.id;
  const all = [...first.rows];
  while (id && id !== 0 && id !== "0" && all.length < maxDocs) {
    const next = cursorBatch(await runCommandRaw({ getMore: id, collection } as unknown as Prisma.InputJsonObject));
    all.push(...next.rows);
    id = next.id;
  }
  return all;
}
