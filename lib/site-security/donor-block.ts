import "server-only";
import { createHmac } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normEmail, normPhone } from "@/lib/site-security/donation-guard-policy";
import { blockRefusalText } from "./donor-block-texts";
import { requestLocale } from "./emergency-texts";

/**
 * Blocking one donor, by hand, from their profile card (owner, 2026-12-20).
 *
 * This is the deliberate counterpart to the donation guard: the guard watches
 * everybody and freezes a key automatically for a few minutes, this is an admin
 * naming one person and saying "not from this one, until I say otherwise".
 *
 * Why it stores three things instead of a user id
 * ----------------------------------------------
 * Blocking the user row alone would be theatre: the same person checks out as a
 * guest with the same e-mail and the block never fires. So a block also carries
 * the HMAC of the e-mail and of the phone, hashed exactly like the guard's keys
 * and never stored in the clear here. A guest checkout matches on those.
 *
 * What a block does NOT do
 * ------------------------
 *  - it does not stop them signing in or reading their own file;
 *  - it does not cancel their existing recurring plans, which keep charging.
 * Both are separate, destructive acts and belong to separate buttons. The
 * dashboard says so beside the switch so nobody assumes otherwise.
 *
 * Fail-open, like everything else in this folder: if the list cannot be read,
 * no block applies. That lets a blocked donor through during an outage, which
 * costs nothing; failing closed would refuse every donation on earth instead.
 */

export const DONOR_BLOCK_COLLECTION = "DonorBlock";

/** Blocks are a hand-made list of tens, not thousands; this is a sanity ceiling. */
const MAX_BLOCKS = 5000;
const CACHE_MS = 5000;
const READ_TIMEOUT_MS = 1000;

export type DonorBlockRow = {
  id: string;
  userId: string | null;
  /** Present only so the dashboard can show who it is; never the raw address. */
  emailHint: string | null;
  phoneHint: string | null;
  reason: string;
  blockedBy: string;
  blockedAt: string;
};

type BlockIndex = {
  userIds: Set<string>;
  emailHashes: Set<string>;
  phoneHashes: Set<string>;
  rows: DonorBlockRow[];
  truncated: boolean;
};

const EMPTY: BlockIndex = {
  userIds: new Set(),
  emailHashes: new Set(),
  phoneHashes: new Set(),
  rows: [],
  truncated: false,
};

const secret = () => process.env.DONATION_ABUSE_HASH_SECRET || process.env.NEXTAUTH_SECRET || "";
/** Same construction as the guard's keys, under its own label so the two never collide. */
const hash = (type: "email" | "phone", value: string) =>
  createHmac("sha256", secret()).update(`mdb:${type}:${value}`).digest("hex").slice(0, 40);

const rawRows = (r: unknown) =>
  ((r as { cursor?: { firstBatch?: Record<string, unknown>[] } })?.cursor?.firstBatch ?? []);

let cached: { expires: number; index: BlockIndex } | null = null;

export function clearDonorBlockCache() {
  cached = null;
}

/**
 * The whole list, cached 5 s. Held in memory on purpose: the donation path asks
 * "is this person blocked?" on every order, and a set lookup against a few dozen
 * entries beats a query and an index for a list this small.
 */
export async function readDonorBlocks(): Promise<BlockIndex> {
  if (cached && cached.expires > Date.now()) return cached.index;
  try {
    const result = await Promise.race([
      prisma.$runCommandRaw({
        find: DONOR_BLOCK_COLLECTION,
        filter: {},
        limit: MAX_BLOCKS,
        /* `find` answers with a cursor whose first batch holds 101 documents by
           default, and this reads that batch and never asks for more. Without
           these two, block number 102 would be stored, shown as saved, and
           quietly never enforced (vercel[bot] on PR #436). `singleBatch` makes
           the server return one batch and close the cursor, and `batchSize`
           makes that batch big enough to be the whole list. */
        batchSize: MAX_BLOCKS,
        singleBatch: true,
        maxTimeMS: READ_TIMEOUT_MS,
      } as Prisma.InputJsonObject),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("DONOR_BLOCK_READ_TIMEOUT")), READ_TIMEOUT_MS),
      ),
    ]);
    const docs = rawRows(result);
    const index: BlockIndex = {
      userIds: new Set(),
      emailHashes: new Set(),
      phoneHashes: new Set(),
      rows: [],
      truncated: docs.length >= MAX_BLOCKS,
    };
    for (const doc of docs) {
      const id = typeof doc._id === "string" ? doc._id : String(doc._id ?? "");
      if (!id) continue;
      const userId = typeof doc.userId === "string" ? doc.userId : null;
      const emailHash = typeof doc.emailHash === "string" ? doc.emailHash : null;
      const phoneHash = typeof doc.phoneHash === "string" ? doc.phoneHash : null;
      if (userId) index.userIds.add(userId);
      if (emailHash) index.emailHashes.add(emailHash);
      if (phoneHash) index.phoneHashes.add(phoneHash);
      index.rows.push({
        id,
        userId,
        emailHint: typeof doc.emailHint === "string" ? doc.emailHint : null,
        phoneHint: typeof doc.phoneHint === "string" ? doc.phoneHint : null,
        reason: typeof doc.reason === "string" ? doc.reason : "",
        blockedBy: typeof doc.blockedBy === "string" ? doc.blockedBy : "",
        blockedAt: typeof doc.blockedAt === "string" ? doc.blockedAt : "",
      });
    }
    index.rows.sort((a, b) => b.blockedAt.localeCompare(a.blockedAt));
    cached = { expires: Date.now() + CACHE_MS, index };
    return index;
  } catch {
    return cached?.index ?? EMPTY;
  }
}

/** True when this donor, or the e-mail or phone they are checking out with, is blocked. */
export async function isDonorBlocked(who: {
  userId?: string | null;
  email?: unknown;
  phone?: unknown;
}): Promise<boolean> {
  const index = await readDonorBlocks();
  if (!index.rows.length) return false;
  if (who.userId && index.userIds.has(who.userId)) return true;
  const email = normEmail(who.email);
  if (email && index.emailHashes.has(hash("email", email))) return true;
  const phone = normPhone(who.phone);
  if (phone && index.phoneHashes.has(hash("phone", phone))) return true;
  return false;
}

/**
 * Only the tail of an address or number, for the dashboard list. Enough for an
 * admin to recognise the row they just created and to undo the right one; not
 * enough to be a second copy of the donor's contact details.
 */
const hint = (value: string, keep: number) =>
  value.length <= keep ? value : `…${value.slice(-keep)}`;

export async function blockDonor(input: {
  userId: string | null;
  email?: unknown;
  phone?: unknown;
  reason: string;
  blockedBy: string;
}): Promise<DonorBlockRow> {
  const email = normEmail(input.email);
  const phone = normPhone(input.phone);
  if (!input.userId && !email && !phone) throw new Error("NOTHING_TO_BLOCK");
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 3) throw new Error("REASON_REQUIRED");

  const id = input.userId ? `u:${input.userId}` : email ? `e:${hash("email", email)}` : `p:${hash("phone", phone!)}`;
  const row: DonorBlockRow = {
    id,
    userId: input.userId,
    emailHint: email ? hint(email, 8) : null,
    phoneHint: phone ? hint(phone, 4) : null,
    reason,
    blockedBy: input.blockedBy.slice(0, 200),
    blockedAt: new Date().toISOString(),
  };
  await prisma.$runCommandRaw({
    update: DONOR_BLOCK_COLLECTION,
    updates: [{
      q: { _id: id },
      u: {
        $set: {
          userId: row.userId,
          emailHash: email ? hash("email", email) : null,
          phoneHash: phone ? hash("phone", phone) : null,
          emailHint: row.emailHint,
          phoneHint: row.phoneHint,
          reason: row.reason,
          blockedBy: row.blockedBy,
          blockedAt: row.blockedAt,
        },
      },
      upsert: true,
    }],
  } as Prisma.InputJsonObject);
  clearDonorBlockCache();
  return row;
}

export async function unblockDonor(id: string): Promise<void> {
  await prisma.$runCommandRaw({
    delete: DONOR_BLOCK_COLLECTION,
    deletes: [{ q: { _id: id }, limit: 1 }],
  } as Prisma.InputJsonObject);
  clearDonorBlockCache();
}

/**
 * The gate, called from every donation-creating path beside the channel
 * switches. 403, and a message that tells a wrongly-blocked donor how to reach
 * a human without telling an abuser which of their details was recognised.
 */
export async function donorBlockRefusal(
  request: NextRequest | Request,
  who: { userId?: string | null; email?: unknown; phone?: unknown },
): Promise<NextResponse | null> {
  let blocked = false;
  try {
    blocked = await isDonorBlocked(who);
  } catch {
    return null;
  }
  if (!blocked) return null;
  const cookieLocale = "cookies" in request
    ? (request as NextRequest).cookies.get("NEXT_LOCALE")?.value
    : undefined;
  const locale = requestLocale(cookieLocale, request.headers.get("referer"));
  return NextResponse.json(
    { error: blockRefusalText(locale), code: "DONOR_BLOCKED" },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );
}
