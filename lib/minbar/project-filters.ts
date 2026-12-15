import "server-only";
import { prisma } from "@/lib/prisma";
import { CATEGORY_ACTIVE_OR_UNSET } from "@/lib/campaign/soft-delete-filter";
import { pickTranslation, translationLocaleWhere } from "@/lib/i18n/translation-fallback";
import { programmeProjectIds } from "./project-filter-options";
import { buildCatalogueNavigation, type CatalogueNavigationLabels } from "./project-catalogue-navigation";
import { messagesFor } from "@/i18n/locale-messages";
import type { MessageObject } from "@/i18n/message-quality";
import type { ProjectCategoryRef } from "./projects";
import type { PrismaClient } from "@prisma/client";
import { miaPath } from "./routes";
import { memoTtl } from "./ttl-memo";

type FilterDatabase = Pick<PrismaClient, "category" | "superCategory" | "globalSettings">;
async function readFilterRows(locale: string, database: FilterDatabase) {
  return Promise.all([
    database.category.findMany({ where: CATEGORY_ACTIVE_OR_UNSET, select: { id: true, name: true, slug: true, previousSlugs: true, icon: true, order: true, translations: { where: translationLocaleWhere(locale), select: { locale: true, name: true, slug: true } } } }),
    database.superCategory.findMany({ where: { isActive: true }, select: { id: true, title: true, slug: true, previousSlugs: true, order: true, translations: { where: translationLocaleWhere(locale), select: { locale: true, title: true, slug: true } }, items: { orderBy: [{ order: "asc" }, { id: "asc" }], select: { kind: true, refId: true } }, blocks: { select: { kind: true, isActive: true, maxItems: true } } } }),
    database.globalSettings.findFirst({ orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, updatedAt: true, projectFilterOrder: true } }),
  ]);
}

/** The public projects page reads the same rows on every visit; cached for a minute (see `memoTtl`). The dashboard always reads fresh. */
const cachedFilterRows = memoTtl("project-filter-rows", 60_000, (locale: string) => readFilterRows(locale, prisma));

/**
 * Only a project's id and active category ids ever get read below (`published`,
 * and the `.some(category => ...)` match)  never title, image, pricing, etc.
 * `ProjectCategoryRef` (the lightweight shape `listProjectCategoryIndex`
 * returns) satisfies this structurally, same as the full `MinbarProject` did
 * before; callers that still pass a full project list keep working unchanged.
 */
export async function readProjectFilterRegistry(locale: string, projects: readonly ProjectCategoryRef[], database: FilterDatabase = prisma) {
  return buildFilterRegistry(locale, projects, await readFilterRows(locale, database));
}

function buildFilterRegistry(locale: string, projects: readonly ProjectCategoryRef[], rows: Awaited<ReturnType<typeof readFilterRows>>) {
  const [categories, programmes, settings] = rows;
  const published = new Set(projects.map(project => project.id));
  const labels = (messagesFor(locale).projects as MessageObject).catalogueNavigation as CatalogueNavigationLabels;
  const items = buildCatalogueNavigation(locale, [
    ...categories.map(row => { const translation = pickTranslation(row.translations, locale); return { key: `category:${row.id}`, id: row.id, kind: "category" as const, name: translation?.name || row.name, slug: translation?.slug || row.slug || row.id, baseSlug: row.slug, previousSlugs: row.previousSlugs, icon: row.icon || "layout-grid", order: row.order, projectIds: projects.filter(project => project.categories.some(category => category.id === row.id)).map(project => project.id) }; }),
    ...programmes.map(row => { const translation = pickTranslation(row.translations, locale); const slug = translation?.slug || row.slug; return { key: `programme:${row.id}`, id: row.id, kind: "programme" as const, name: translation?.title || row.title, slug, href: miaPath("projectDetail", locale, encodeURIComponent(slug)), baseSlug: row.slug, previousSlugs: row.previousSlugs, icon: "landmark", order: row.order, projectIds: programmeProjectIds(row.items, row.blocks, published) }; }),
  ], settings?.projectFilterOrder, labels);
  return { items, settings };
}

export async function listProjectFilters(locale: string, projects: readonly ProjectCategoryRef[]) { return buildFilterRegistry(locale, projects, await cachedFilterRows(locale)).items; }
