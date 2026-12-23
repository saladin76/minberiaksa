import "server-only";
import { createHmac } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import type { TurnstileCheck } from "./turnstile";

/**
 * What Turnstile actually refuses.
 *
 * The check went live on 2026-12-20 and the owner asked two days later whether
 * it could come out: donations felt lower, and the donation guard had grown
 * stronger in the meantime. The honest answer was that nobody could tell. A
 * refusal was returned to the browser as `TURNSTILE_FAILED` and recorded
 * nowhere, so "is this costing us real donors?" had no number behind it — only
 * the lines in `./turnstile.ts`, which log Cloudflare being unreachable (a
 * fail-open, where the visitor is let through) and not a visitor being stopped.
 *
 * This records the stop. It changes no behaviour and refuses nobody new; it
 * only makes the question answerable, in the shape that answers it: how many,
 * from how many distinct sources, and which of the two reasons. The charge
 * total is deliberately not among them: at the point of refusal it has not been
 * worked out yet, and a field that is always empty misstates what is collected. Many refusals
 * from one source is a bot being held off, which is the check working. A few
 * each from many sources is real donors being turned away, which is the case
 * for taking it out.
 *
 * Hashed like the donation guard's keys (HMAC with the deployment's secret,
 * truncated), because the guard's own console states the rule for this area:
 * hashed keys only, no personal data. A count of distinct sources needs to tell
 * two visitors apart, not name either.
 */

export const TURNSTILE_REFUSALS = "TurnstileRefusal";

/** 90 days, matching the guard's own events: long enough to compare a month either side of a change. */
const RETAIN_MS = 90 * 864e5;

const secret = () => process.env.DONATION_ABUSE_HASH_SECRET || process.env.NEXTAUTH_SECRET || "";
const hashIp = (ip: string) => createHmac("sha256", secret()).update(`mts:ip:${ip}`).digest("hex").slice(0, 40);
const raw = (cmd: Record<string, unknown>) => prisma.$runCommandRaw(cmd as Prisma.InputJsonObject);
const rows = (r: unknown) => ((r as { cursor?: { firstBatch?: Record<string, unknown>[] } })?.cursor?.firstBatch ?? []);

/**
 * The country from a header the edge set, and never an IP lookup. The lookup
 * used elsewhere reaches the network, and this runs while a visitor is already
 * being refused: a slow answer here would make a bad moment worse. An unknown
 * country is recorded as such rather than guessed.
 */
function countryFromHeaders(headers: Pick<Headers, "get">): string | null {
  const trusted =
    process.env.VERCEL === "1"
      ? headers.get("x-vercel-ip-country")
      : process.env.TRACKING_TRUST_CLOUDFLARE === "true"
        ? headers.get("cf-ipcountry")
        : null;
  const code = trusted?.trim().toUpperCase();
  return code && /^[A-Z]{2}$/.test(code) && code !== "XX" ? code : null;
}

/**
 * Record one refusal. Never awaited by the caller and never throws: a visitor
 * is being refused either way, and a write that fails must not turn that
 * refusal into a 500. Writes are fire-and-forget, with the guard's own
 * occasional sweep of expired rows.
 */
export function recordTurnstileRefusal(input: {
  reason: Extract<TurnstileCheck, { ok: false }>["reason"];
  headers: Pick<Headers, "get">;
  ip: string | null;
  currency: string | null;
}): void {
  const now = Date.now();
  try {
    void raw({
      insert: TURNSTILE_REFUSALS,
      documents: [
        {
          at: now,
          reason: input.reason,
          ipHash: input.ip ? hashIp(input.ip) : null,
          country: countryFromHeaders(input.headers),
          currency: input.currency?.slice(0, 8) ?? null,
          expiresAt: now + RETAIN_MS,
        },
      ],
    })
      .then(() =>
        Math.random() < 0.02
          ? raw({ delete: TURNSTILE_REFUSALS, deletes: [{ q: { expiresAt: { $lt: now } }, limit: 0 }] })
          : null,
      )
      .catch(() => {});
  } catch {
    /* A refusal is still a refusal if we failed to write it down. */
  }
}

export type TurnstileRefusalSummary = {
  days: number;
  total: number;
  sources: number;
  byReason: { missing_token: number; invalid_token: number };
  byCountry: { country: string | null; n: number }[];
};

/**
 * The figures the keep-or-remove decision needs. `sources` is what separates
 * one bot from many donors, so it is counted rather than inferred from `total`.
 */
export async function turnstileRefusalSummary(days = 7): Promise<TurnstileRefusalSummary> {
  const since = Date.now() - Math.max(1, days) * 864e5;
  const empty: TurnstileRefusalSummary = {
    days,
    total: 0,
    sources: 0,
    byReason: { missing_token: 0, invalid_token: 0 },
    byCountry: [],
  };
  try {
    const [totals, distinct, countries] = await Promise.all([
      raw({
        aggregate: TURNSTILE_REFUSALS,
        pipeline: [{ $match: { at: { $gte: since } } }, { $group: { _id: "$reason", n: { $sum: 1 } } }],
        cursor: {},
        maxTimeMS: 3000,
      }),
      raw({
        aggregate: TURNSTILE_REFUSALS,
        pipeline: [
          { $match: { at: { $gte: since }, ipHash: { $ne: null } } },
          { $group: { _id: "$ipHash" } },
          { $count: "n" },
        ],
        cursor: {},
        maxTimeMS: 3000,
      }),
      raw({
        aggregate: TURNSTILE_REFUSALS,
        pipeline: [
          { $match: { at: { $gte: since } } },
          { $group: { _id: "$country", n: { $sum: 1 } } },
          { $sort: { n: -1 } },
          { $limit: 10 },
        ],
        cursor: {},
        maxTimeMS: 3000,
      }),
    ]);
    const out = { ...empty, byReason: { ...empty.byReason } };
    for (const row of rows(totals)) {
      const n = Number(row.n) || 0;
      out.total += n;
      if (row._id === "missing_token" || row._id === "invalid_token") out.byReason[row._id] += n;
    }
    out.sources = Number(rows(distinct)[0]?.n) || 0;
    out.byCountry = rows(countries).map((row) => ({
      country: typeof row._id === "string" ? row._id : null,
      n: Number(row.n) || 0,
    }));
    return out;
  } catch {
    /* The console asks for this beside everything else it shows; one slow or
       missing collection must not empty the whole panel. */
    return empty;
  }
}
