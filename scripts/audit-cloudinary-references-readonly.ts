/**
 * Read-only: which Cloudinary accounts do the stored image/video URLs point to?
 *
 *   cd ~/minberiaksa-release-final
 *   node --import tsx scripts/audit-cloudinary-references-readonly.ts
 *
 * Scans every MongoDB collection (except the big log/event ones) for `res.cloudinary.com/<cloud>/...` URLs and prints,
 * per collection and cloud name: how many documents mention it and how many distinct URLs. Counts only: no URL,
 * no document id and no donor data is printed. No writes, no Cloudinary calls.
 *
 * Use it to size a migration between Cloudinary accounts before touching anything.
 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";

loadEnvConfig(process.cwd(), false);

const prisma = new PrismaClient({ log: [] });
const SKIP = new Set(["AuditLog", "ConversionEvent", "SiteVisitor", "CommunicationDelivery", "CommunicationProviderEvent", "CommunicationAudienceMember", "SiteVisit", "WebhookEvent"]);
const URL_RE = /https:\/\/res\.cloudinary\.com\/([A-Za-z0-9_-]+)\/(image|video|raw)\/upload\/[^"'\\\s)]+/g;

type Doc = Record<string, unknown>;
const batchOf = (reply: unknown): Doc[] => {
  const arr = (reply as { cursor?: { firstBatch?: unknown } } | null)?.cursor?.firstBatch as unknown;
  return Array.isArray(arr) ? (arr as Doc[]) : [];
};
const PAGE = 300;

async function main() {
  const listed = (await prisma.$runCommandRaw({ listCollections: 1, nameOnly: true } as never)) as { cursor?: { firstBatch?: Array<{ name: string }> } };
  const names = (listed.cursor?.firstBatch ?? []).map(c => c.name).filter(n => !n.startsWith("system.") && !SKIP.has(n)).sort();

  const rows: Array<{ collection: string; cloud: string; kind: string; documents: number; distinctUrls: number }> = [];
  const totals = new Map<string, Set<string>>();
  for (const name of names) {
    const perKey = new Map<string, { docs: number; urls: Set<string> }>();
    let after: unknown = undefined;
    for (;;) {
      // Page by _id instead of keeping a server cursor open (cursor ids exceed 2^53 and do not survive JSON).
      const filter = after === undefined ? {} : { _id: { $gt: after } };
      const docs = batchOf(await prisma.$runCommandRaw({ find: name, filter, sort: { _id: 1 }, limit: PAGE, batchSize: PAGE } as never));
      for (const doc of docs) {
        const text = JSON.stringify(doc);
        if (!text.includes("res.cloudinary.com")) continue;
        const seen = new Set<string>();
        for (const m of text.matchAll(URL_RE)) {
          const key = `${m[1]}|${m[2]}`;
          const entry = perKey.get(key) ?? perKey.set(key, { docs: 0, urls: new Set() }).get(key)!;
          if (!seen.has(key)) { entry.docs += 1; seen.add(key); }
          entry.urls.add(m[0]);
          (totals.get(key) ?? totals.set(key, new Set()).get(key)!).add(m[0]);
        }
      }
      if (docs.length < PAGE) break;
      after = docs[docs.length - 1]!._id;
    }
    for (const [key, v] of perKey) {
      const [cloud, kind] = key.split("|");
      rows.push({ collection: name, cloud: cloud!, kind: kind!, documents: v.docs, distinctUrls: v.urls.size });
    }
  }

  console.log(JSON.stringify({
    scannedCollections: names.length,
    skipped: [...SKIP],
    totalsByCloudAndKind: [...totals].map(([key, urls]) => { const [cloud, kind] = key.split("|"); return { cloud, kind, distinctUrls: urls.size }; }).sort((a, b) => b.distinctUrls - a.distinctUrls),
    byCollection: rows.sort((a, b) => b.distinctUrls - a.distinctUrls),
    note: "Counts only. 'cloud' is the account name inside the URL. A migration changes only that URL segment (and version if the upload returns a new one).",
  }, null, 2));
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
