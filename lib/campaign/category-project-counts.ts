import type { PrismaClient } from "@prisma/client";

export type CategoryProjectCounts = {
  published: number;
  archived: number;
  deleted: number;
  total: number;
  /** Of the published, those the catalogue actually lists: a project written
   *  for a page of its own is not browsable, so a public card counting it
   *  would promise projects nobody can reach. The dashboard wants `published`,
   *  which stays the whole truth. */
  listed: number;
};

/** The public catalogue uses Campaign.categoryIds, not stale inverse Category.campaignIds. */
export async function categoryProjectCounts(database: Pick<PrismaClient, "campaign">, categoryIds: readonly string[]) {
  const ids = [...new Set(categoryIds)];
  const counts = new Map<string, CategoryProjectCounts>(ids.map(id => [id, { published: 0, archived: 0, deleted: 0, total: 0, listed: 0 }]));
  if (!ids.length) return counts;
  const all = await database.campaign.findMany({ where: { categoryIds: { hasSome: ids } }, select: { categoryIds: true, isActive: true, isDeleted: true, unlisted: true } });
  for (const row of all) for (const id of new Set(row.categoryIds)) {
    const count = counts.get(id); if (!count) continue;
    if (row.isDeleted === true) { count.deleted++; continue; }
    count.total++;
    if (row.isActive !== true) continue;
    count.published++;
    if (row.unlisted !== true) count.listed++;
  }
  for (const count of counts.values()) count.archived = Math.max(0, count.total - count.published);
  return counts;
}
