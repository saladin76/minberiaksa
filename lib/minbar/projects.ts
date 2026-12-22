import { publicRichText, type PublicRichNode } from "@/lib/content/public-rich-text";
import { applyPublicPreview, type PublicPreviewDraft } from "@/lib/content-editor/public-preview";
import "server-only";

import { describeVideoSource } from "@/lib/content/video-platform";
import { prisma } from "@/lib/prisma";
import { CATEGORY_ACTIVE_OR_UNSET, NOT_SOFT_DELETED, NOT_UNLISTED } from "@/lib/campaign/soft-delete-filter";
import { pickTranslation, translationLocaleWhere } from "@/lib/i18n/translation-fallback";
import { whereByIdOrAnyLocaleSlug } from "@/lib/slug";
import { FUNDRAISING_SHARES, cardShareCounts, parseSuggestedShareCounts } from "@/lib/campaign/campaign-modes";
import { parseShareLabels } from "@/lib/campaign/share-labels";
import { cardDonationAmounts, parseSuggestedDonations } from "@/lib/campaign/suggested-donations";
import { contentToBlocks, type ArticleBlock } from "@/lib/blog/rich-text";
import { PAID_DONATION_FILTER } from "@/lib/dashboard/donation-usd-revenue";
import { normalizeSeoFields, type ProjectSeoFields } from "@/lib/campaign/project-seo";
import { parseRecommendedFrequency } from "@/lib/minbar/recommended-frequency";
import { selectProjectImages } from "@/lib/minbar/project-image-fallback";
import { mergeProjectPriorityGroups } from "@/lib/minbar/project-order";
import { parseCategoryPriorities } from "@/lib/campaign/categories";
import { orderProjectsInCategory } from "@/lib/content-editor/project-order";
import { RANKED_CAMPAIGNS, UNRANKED_CAMPAIGNS } from "@/lib/campaign/priority-filter";
import { getRestorationProgrammeProjectIds } from "./restoration-programme";
import { selectProgrammeRelatedProjects } from "./project-filter-options";
import type { CartFreqKey } from "@/lib/minbar/cart";
import type { Prisma } from "@prisma/client";
import { memoTtl } from "./ttl-memo";

/**
 * Project data for the Minbar pages.
 *
 * The handoff shipped `Minbar/projects-data.js` as mock data and
 * `SOURCE_OF_TRUTH.md` names its production replacement explicitly:
 * "projects-data.js + projects-i18n.js → Projects API (CMS)". That CMS already
 * exists here as `Campaign` + `CampaignTranslation`, so this module is the
 * mapping layer rather than a copy of the mock file.
 *
 * Field mapping:
 *   slug        ← CampaignTranslation.slug || Campaign.slug || id
 *   title/text  ← translation for the locale → en → base Arabic
 *   raised      ← currentAmount   (baseline + settled items; never recomputed here)
 *   goal        ← targetAmount, or null for OPEN campaigns, which the design
 *                 renders without a progress bar
 *   region      ← first category slug, which is how the handoff's filters group
 *   image       ← per-locale cover when set, else images[0]
 *   images      ← the whole gallery, with the per-locale cover first
 *   videoUrl    ← per-locale video when set, else Campaign.videoUrl
 *   categories  ← active categories the campaign is filed under, in order
 *   shares      ← set only for a سهوم campaign (fundraisingMode SHARES with a
 *                 positive sharePriceUSD): the donor gives whole shares and
 *                 the amount is always count × price
 *
 * Amounts are USD as stored; the display layer converts with the visitor's
 * selected rate. `DEVELOPER_HANDOFF §10` is explicit that currency conversion is
 * independent of language and that the donation's value never changes with it.
 */

export interface MinbarProject {
  id: string;
  categoryPriorities?: Record<string, number>;
  slug: string;
  /** Stable Arabic/base slug, independent of the visitor's translated URL. */
  baseSlug?: string;
  /** Set only when an old saved URL was resolved; the page redirects it. */
  redirectedFrom?: string;
  title: string;
  /** The description as plain text (it is stored as Tiptap JSON, HTML or text). */
  text: string;
  /**
   * The description's structure  headings, paragraphs, list items. Filled
   * by `getProject` only; lists (cards) leave it empty to keep pages light.
   */
  body: ArticleBlock[];
  richBody?: PublicRichNode[];
  image: string | null;
  imageAlt?: string;
  /** Category slug  the handoff's regional filter key (gaza, al-quds, …). */
  region: string | null;
  regionLabel: string | null;
  /** USD. `null` goal means an open-ended campaign: no bar, no percentage. */
  raised: number;
  goal: number | null;
  /** Every photo of the campaign, the cover (per-locale when set) first. */
  images: string[];
  /** Alternate same-campaign images used only when a cover URL fails. */
  coverFallbacks?: string[];
  /** Per-locale video when set, else the campaign's own. */
  videoUrl: string | null;
  /** Every category the campaign is filed under. `region` is the first. */
  categories: Array<{ id: string; slug: string | null; label: string }>;
  /** Quick-pick amounts configured per campaign, if any. */
  suggestedAmounts: number[] | null;
  /** Optional project donation prefill, stored in USD. */
  defaultDonationAmountUSD: number | null;
  /**
   * Quick-pick amounts per currency code, in that currency (not USD). Used
   * in place of `suggestedAmounts` for a visitor browsing in that currency.
   */
  suggestedAmountsByCurrency: Record<string, number[]> | null;
  /**
   * The (up to three, USD) amounts the campaign card offers: the dashboard's
   * picks from `suggestedAmounts`, else 100 / 500 / 1000. The campaign page
   * offers the whole list.
   */
  cardAmounts: number[];
  priority: number | null;
  /**
   * Set on a سهوم (shares) campaign: donors pick a number of shares rather
   * than an amount. `null` for an ordinary amount campaign.
   */
  shares: MinbarProjectShares | null;
  /**
   * The cadence the card's giving dialog badges as recommended; null when
   * the campaign recommends none. Unset on the campaign means "monthly".
   */
  recommendedFrequency: CartFreqKey | null;
}

export interface MinbarProjectShares {
  /** Price of one share, USD. */
  priceUSD: number;
  /** Quick-pick share counts, ascending (the campaign page). */
  counts: number[];
  /** The (up to three) counts the campaign card offers; default 1 / 2 / 5. */
  cardCounts: number[];
  /** The price of one share in a given currency, set by an admin (not USD). */
  priceByCurrency: Record<string, number> | null;
  /**
   * The campaign's own name for its unit in this locale (e.g. خروف / خراف),
   * or `null` to use the generic "share / shares" wording.
   */
  unit: { singular: string; plural: string } | null;
}

/** Prisma select shared by every read here, so the shape can't drift. */
function selectFor(locale: string) {
  return {
    id: true,
    slug: true,
    title: true,
    description: true,
    images: true,
    imageAlt: true,
    videoUrl: true,
    targetAmount: true,
    currentAmount: true,
    goalType: true,
    priority: true,
    suggestedDonations: true,
    fundraisingMode: true,
    sharePriceUSD: true,
    suggestedShareCounts: true,
    shareLabels: true,
    recommendedFrequency: true,
    categoryPriorities: true,
    createdAt: true,
    categories: {
      where: CATEGORY_ACTIVE_OR_UNSET,
      select: {
        id: true,
        slug: true,
        name: true,
        isActive: true,
        translations: { where: translationLocaleWhere(locale), select: { locale: true, name: true } },
      },
    },
    translations: {
      where: translationLocaleWhere(locale),
      select: { locale: true, title: true, description: true, slug: true, image: true, imageAlt: true, videoUrl: true },
    },
  } as const;
}

/**
 * MongoDB sorts nulls first for an ascending nullable `priority`. Query the
 * ranked and unranked groups separately so every public surface follows the
 * same rule: explicit priority first, newest unranked projects after it.
 */
async function readPublishedCampaignRows(
  locale: string,
  options: { categoryId?: string; limit?: number; includeUnlisted?: boolean } = {},
): Promise<CampaignRow[]> {
  const baseWhere: Prisma.CampaignWhereInput = {
    AND: [
      { isActive: true },
      NOT_SOFT_DELETED,
      /* Projects written for a page of their own stay out of the catalogue,
         but must still be found where a page or a basket row names one. */
      ...(options.includeUnlisted ? [] : [NOT_UNLISTED]),
      ...(options.categoryId ? [{ categoryIds: { has: options.categoryId } }] : []),
    ],
  };
  const prioritizedWhere: Prisma.CampaignWhereInput = {
    AND: [baseWhere, RANKED_CAMPAIGNS],
  };
  const unprioritizedWhere: Prisma.CampaignWhereInput = {
    AND: [baseWhere, UNRANKED_CAMPAIGNS],
  };
  const limit = Number.isInteger(options.limit) && Number(options.limit) > 0
    ? Number(options.limit)
    : undefined;
  const select = selectFor(locale);
  const readPrioritized = (take?: number) => prisma.campaign.findMany({
    where: prioritizedWhere,
    orderBy: [{ priority: "asc" }, { createdAt: "desc" }, { id: "desc" }],
    ...(take ? { take } : {}),
    select,
  });
  const readUnprioritized = (take?: number) => prisma.campaign.findMany({
    where: unprioritizedWhere,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...(take ? { take } : {}),
    select,
  });

  if (limit === undefined) {
    const [prioritized, unprioritized] = await Promise.all([
      readPrioritized(),
      readUnprioritized(),
    ]);
    return mergeProjectPriorityGroups(
      prioritized as unknown as CampaignRow[],
      unprioritized as unknown as CampaignRow[],
    );
  }

  const prioritized = await readPrioritized(limit);
  const remaining = Math.max(0, limit - prioritized.length);
  const unprioritized = remaining === 0
    ? []
    : await readUnprioritized(remaining);

  return mergeProjectPriorityGroups(
    prioritized as unknown as CampaignRow[],
    unprioritized as unknown as CampaignRow[],
    limit,
  );
}

type CampaignRow = {
  id: string;
  recommendedFrequency: string | null;
  slug: string | null;
  title: string;
  description: string;
  images: string[];
  imageAlt?: string | null;
  videoUrl: string | null;
  targetAmount: number;
  currentAmount: number;
  goalType: string;
  priority: number | null;
  suggestedDonations: unknown;
  fundraisingMode: string;
  sharePriceUSD: number | null;
  suggestedShareCounts: unknown;
  shareLabels: unknown;
  categoryPriorities: unknown;
  createdAt: Date;
  categories: Array<{
    id: string;
    slug: string | null;
    name: string;
    isActive?: boolean | null;
    translations: Array<{ locale: string; name: string }>;
  }>;
  translations: Array<{
    locale: string;
    title: string;
    description: string;
    slug: string | null;
    image: string | null;
    imageAlt?: string | null;
    videoUrl: string | null;
  }>;
};

/**
 * The shares setup of a سهوم campaign, or `null`. A SHARES campaign saved
 * without a usable price is treated as an amount campaign: there is nothing
 * to multiply a count by.
 */
function sharesFor(row: CampaignRow, locale: string): MinbarProjectShares | null {
  if (row.fundraisingMode !== FUNDRAISING_SHARES) return null;
  const price = Number(row.sharePriceUSD);
  if (!Number.isFinite(price) || price <= 0) return null;
  /* Only this locale's unit name: a French page must not borrow the Arabic
     خراف because French was left blank  the generic wording reads better. */
  const unit = parseShareLabels(row.shareLabels)?.[locale] ?? null;
  const shareConfig = parseSuggestedShareCounts(row.suggestedShareCounts);
  return {
    priceUSD: price,
    counts: shareConfig.counts,
    cardCounts: cardShareCounts(shareConfig),
    priceByCurrency: shareConfig.priceByCurrency && Object.keys(shareConfig.priceByCurrency).length ? shareConfig.priceByCurrency : null,
    unit: unit ? { singular: unit.singular, plural: unit.plural } : null,
  };
}

/**
 * The published-project list, shared for a short time across requests.
 *
 * The database is a long round trip from the server (~130 ms each), and this list
 * (every published campaign with its categories and translations) was re-read on
 * every project page (related projects), programme page and list page. It is kept
 * for PUBLISHED_ROWS_TTL_MS, so a list may show an edit up to that much later.
 * A single project page still reads its own project fresh on every request
 * (getProject), so unpublishing a project takes effect on its own page at once.
 * Each caller gets its own array copy; rows are never mutated (see toProject).
 */
const PUBLISHED_ROWS_TTL_MS = 60_000;
const publishedRowsCache = new Map<string, { expires: number; rows: Promise<CampaignRow[]> }>();
export function clearPublishedCampaignCache(): void { publishedRowsCache.clear(); }
async function findPublishedCampaignRows(
  locale: string,
  options: { categoryId?: string; limit?: number; includeUnlisted?: boolean } = {},
): Promise<CampaignRow[]> {
  // Only the production server shares the list; tests and development always read fresh.
  if (!(typeof process !== "undefined" && process.env?.NODE_ENV === "production")) return readPublishedCampaignRows(locale, options);
  const key = JSON.stringify([locale, options.categoryId ?? null, options.limit ?? null, options.includeUnlisted === true]);
  const now = Date.now();
  const hit = publishedRowsCache.get(key);
  if (hit && hit.expires > now) return [...(await hit.rows)];
  if (publishedRowsCache.size > 500) publishedRowsCache.clear();
  const rows = readPublishedCampaignRows(locale, options);
  publishedRowsCache.set(key, { expires: now + PUBLISHED_ROWS_TTL_MS, rows });
  // A failed read is never served from the cache.
  rows.catch(() => { if (publishedRowsCache.get(key)?.rows === rows) publishedRowsCache.delete(key); });
  return [...(await rows)];
}

function toProject(row: CampaignRow, locale: string, detail = false): MinbarProject {
  const t = pickTranslation(row.translations, locale);
  // Preview drafts can supply their own category rows; apply the same public
  // visibility rule here as in the database selection, without changing links.
  const categories = (row.categories ?? []).filter(category => category.isActive !== false);
  const category = categories[0];
  const categoryT = pickTranslation(category?.translations ?? [], locale);

  // An OPEN campaign has no fixed target, so the design shows no bar and no
  // percentage rather than a bar against a number that means nothing.
  const goal = row.goalType === "OPEN" ? null : row.targetAmount;

  const suggested =
    row.suggestedDonations &&
    typeof row.suggestedDonations === "object" &&
    Array.isArray((row.suggestedDonations as { amounts?: unknown }).amounts)
      ? ((row.suggestedDonations as { amounts: unknown[] }).amounts.filter(
          (n): n is number => typeof n === "number" && n > 0
        ) as number[])
      : null;

  /* Descriptions are written in the dashboard's rich-text editor and stored
     as Tiptap JSON (older rows: HTML or plain text). Shown raw, the page and
     its meta description printed the JSON. */
  const rawDescription = t?.description || row.description;
  /* Markdown pasted into the editor arrives as paragraphs that still start
     with "###" or "- "; read those as the heading or list item they are. */
  const body = contentToBlocks(rawDescription).map((block): ArticleBlock => {
    if (block.kind !== "p") return block;
    const heading = block.text.match(/^#{1,6}\s+(.+)$/);
    if (heading) return { kind: "h2", text: heading[1] };
    const item = block.text.match(/^[-*•]\s+(.+)$/);
    return item ? { kind: "li", text: item[1] } : block;
  });
  const text = body.length ? body.map((b) => b.text).join(" ").replace(/\s+/g, " ").trim() : rawDescription;

  const donationConfig = parseSuggestedDonations(row.suggestedDonations);
  const byCurrency = row.suggestedDonations ? donationConfig.byCurrency : {};
  const { cover, images, coverFallbacks } = selectProjectImages(t?.image, row.images);

  return {
    id: row.id,
    categoryPriorities: parseCategoryPriorities(row.categoryPriorities),
    slug: t?.slug || row.slug || row.id,
    baseSlug: row.slug || row.id,
    title: t?.title || row.title,
    text,
    ...(detail ? { richBody: publicRichText(rawDescription) } : {}),
    body: detail ? (body.length ? body : [{ kind: "p", text }]) : [],
    image: cover,
    coverFallbacks,
    imageAlt: t?.imageAlt || row.imageAlt || t?.title || row.title,
    images,
    videoUrl: t?.videoUrl || row.videoUrl || null,
    categories: categories.map((c) => ({
      id: c.id,
      slug: c.slug,
      label: pickTranslation(c.translations ?? [], locale)?.name || c.name,
    })),
    suggestedAmountsByCurrency: Object.keys(byCurrency).length ? byCurrency : null,
    cardAmounts: cardDonationAmounts(donationConfig),
    defaultDonationAmountUSD: donationConfig.defaultAmountUSD,
    region: category?.slug ?? null,
    regionLabel: categoryT?.name || category?.name || null,
    raised: row.currentAmount,
    goal,
    suggestedAmounts: suggested && suggested.length ? suggested : null,
    priority: row.priority,
    shares: sharesFor(row, locale),
    recommendedFrequency: parseRecommendedFrequency(row.recommendedFrequency),
  };
}

/**
 * Every published project, ordered the way the design lists them: prioritised
 * campaigns first (ascending priority), then newest.
 */
/**
 * The published projects. By default the catalogue: what people browse.
 *
 * `includeUnlisted` adds the projects the team writes for a page of their own.
 * Pass it wherever a project is looked up BY NAME rather than browsed - the
 * Ramadan pages, the basket and the checkout - because leaving it off there
 * would drop a donor's line.
 */
export async function listProjects(locale: string, limit?: number, options: { includeUnlisted?: boolean } = {}): Promise<MinbarProject[]> {
  const rows = await findPublishedCampaignRows(locale, { limit, ...options });
  return rows.map((row) => toProject(row, locale));
}

/**
 * One page of the published catalogue, optionally narrowed to one category.
 *
 * Two different orderings, matching the two existing (single-page) readers
 * this generalises:
 *  - No category (`listProjects`'s order): prioritised first, then newest.
 *    The priority group and the newest-unprioritised group come from two
 *    separate queries merged in application code
 *    (`mergeProjectPriorityGroups`), so there is no single sort key to resume
 *    from across that boundary  `offset` is a plain skip, not a keyset
 *    cursor. A skip re-reads every row up to `offset + limit` on each call
 *    (through `findPublishedCampaignRows`'s own cache); still strictly less
 *    than the unbounded fetch this replaces, and cheap at this catalogue's
 *    size. A newly published project between two page loads can shift later
 *    pages by one row  the same way every offset-paginated list can.
 *  - A category given (`listProjectsInCategory`'s order): the dashboard's own
 *    per-category override (`categoryPriorities`) comes first, ties falling
 *    back to the global order. That ordering needs every row in the category
 *    sorted together before any page can be cut from it (a later row can
 *    outrank an earlier one), so this branch fetches the whole category
 *    bounded by how many projects are actually filed under it, never by the
 *    size of the whole catalogue  and pages happen in memory.
 */
export async function listProjectsPage(
  locale: string,
  options: { limit: number; offset?: number; categoryId?: string }
): Promise<{ items: MinbarProject[]; hasMore: boolean }> {
  const limit = Math.max(1, Math.min(60, Math.trunc(options.limit) || 1));
  const offset = Math.max(0, Math.trunc(options.offset ?? 0));

  if (options.categoryId) {
    const rows = await findPublishedCampaignRows(locale, { categoryId: options.categoryId });
    const ordered = orderProjectsInCategory(rows, options.categoryId);
    const page = ordered.slice(offset, offset + limit);
    return { items: page.map((row) => toProject(row, locale)), hasMore: ordered.length > offset + limit };
  }

  const rows = await findPublishedCampaignRows(locale, {
    limit: offset + limit + 1, // +1 row tells us hasMore without a second count query
  });
  const page = rows.slice(offset, offset + limit);
  return { items: page.map((row) => toProject(row, locale)), hasMore: rows.length > offset + limit };
}

/** The minimum a project needs to be counted toward a filter chip: its id and
 * which active categories it sits in. `readProjectFilterRegistry` never reads
 * anything else off a project, so this is what `listProjectCategoryIndex`
 * below returns instead of the full card data `listProjects` loads  the
 * catalogue page no longer needs every project's images/description/pricing
 * in memory just to compute filter counts. */
export type ProjectCategoryRef = { id: string; categories: Array<{ id: string }> };

/**
 * Every published project's id and active category ids, for filter-chip
 * counts (`lib/minbar/project-filters.ts`)  never the full card data.
 */
async function readProjectCategoryIndex(): Promise<ProjectCategoryRef[]> {
  const rows = await prisma.campaign.findMany({
    where: { AND: [{ isActive: true }, NOT_SOFT_DELETED, NOT_UNLISTED] },
    select: { id: true, categories: { select: { id: true, isActive: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    // Same rule `toProject` applies to a loaded project's own `categories`:
    // only `isActive === false` is excluded, null/undefined counts as active.
    categories: (row.categories ?? []).filter((c) => c.isActive !== false).map((c) => ({ id: c.id })),
  }));
}

const cachedProjectCategoryIndex = memoTtl("project-category-index", 60_000, readProjectCategoryIndex);
/** Cached for a minute: the projects page reads it on every visit (see `memoTtl`). */
export async function listProjectCategoryIndex(): Promise<ProjectCategoryRef[]> {
  return cachedProjectCategoryIndex();
}

/**
 * Every published campaign's identifiers  its id, base slug and the slug in
 * every language  mapped to its id. A cart row stores the slug of the page it
 * was added on, so a gift added on /en and paid on /ar carries a slug the
 * Arabic project list does not have; the checkout resolves it through this.
 */
export async function listProjectSlugAliases(): Promise<Record<string, string>> {
  const rows = await prisma.campaign.findMany({
    where: { AND: [{ isActive: true }, NOT_SOFT_DELETED] },
    select: { id: true, slug: true, translations: { select: { slug: true } } },
  });
  const aliases: Record<string, string> = {};
  for (const row of rows) {
    aliases[row.id] = row.id;
    if (row.slug) aliases[row.slug] = row.id;
    for (const t of row.translations) if (t.slug) aliases[t.slug] = row.id;
  }
  return aliases;
}

/**
 * Every published project filed under one category, in the same order.
 *
 * Filtered on `categoryIds` rather than on `MinbarProject.region`: region is
 * only the FIRST category's slug, so a campaign in both a place and a type
 * would be invisible on one of the two pages.
 */
export async function listProjectsInCategory(
  categoryId: string,
  locale: string,
  limit?: number
): Promise<MinbarProject[]> {
  const rows = await findPublishedCampaignRows(locale, { categoryId });

  /* The order an admin set for THIS category (`categoryPriorities`, from the
     categories dashboard) comes first; campaigns without one follow in the
     site-wide order. Sorted here because the priority lives in a JSON map. */
  const ordered = orderProjectsInCategory(rows, categoryId);

  return (limit ? ordered.slice(0, limit) : ordered).map((row) => toProject(row, locale));
}

/**
 * One project by its slug in this locale.
 *
 * Looks in the per-locale translation slugs as well as the base slug, because
 * `PRODUCTION_SEO_CONTRACT.md` gives every language its own slug and a visitor
 * on `/fr/projects/<french-slug>` must resolve.
 */
export async function getProject(slug: string, locale: string, draft?: PublicPreviewDraft): Promise<MinbarProject | null> {
  /* `id` is a Mongo ObjectId column: handing it an arbitrary slug makes Prisma
     throw rather than miss, which turns every unknown project URL into a 500
     instead of a 404. `whereByIdOrAnyLocaleSlug` only matches on `id` when the
     key actually looks like one. */
  let row = (draft?.seed ?? await prisma.campaign.findFirst({
    where: {
      AND: [...(draft ? [] : [{ isActive: true }]), NOT_SOFT_DELETED, whereByIdOrAnyLocaleSlug(slug, "translations", true)],
    },
    select: selectFor(locale),
  })) as unknown as CampaignRow | null;

  let redirectedFrom: string | undefined;
  if (!row && !draft) {
    const alias = await prisma.campaignSlugRedirect.findUnique({
      where: { locale_slug: { locale, slug } },
      select: { campaignId: true },
    });
    if (alias) {
      row = (await prisma.campaign.findFirst({
        where: { AND: [{ id: alias.campaignId }, { isActive: true }, NOT_SOFT_DELETED] },
        select: selectFor(locale),
      })) as unknown as CampaignRow | null;
      if (row) redirectedFrom = slug;
    }
  }

  if (!row) return null;
  const project = toProject(applyPublicPreview(row, draft), locale, true);
  return redirectedFrom ? { ...project, redirectedFrom } : project;
}

/**
 * The SEO fields an admin set on the campaign's SEO page (`SeoPanel`):
 * this locale's (the campaign document for Arabic, the translation
 * otherwise) and the campaign-level ones. They are not in the Prisma model,
 * so they are read from the raw documents, as the legacy campaign page does.
 */
export async function getProjectSeo(
  projectId: string,
  locale: string
): Promise<{ locale: ProjectSeoFields; campaign: ProjectSeoFields }> {
  const firstDoc = (result: unknown) =>
    ((result as { cursor?: { firstBatch?: unknown[] } })?.cursor?.firstBatch ?? [])[0] ?? null;
  try {
    const [campaignResult, translationResult] = await Promise.all([
      prisma.$runCommandRaw({ find: "Campaign", filter: { _id: { $oid: projectId } }, limit: 1 }),
      locale === "ar"
        ? Promise.resolve(null)
        : prisma.$runCommandRaw({ find: "CampaignTranslation", filter: { campaignId: { $oid: projectId }, locale }, limit: 1 }),
    ]);
    const campaign = normalizeSeoFields(firstDoc(campaignResult));
    return { campaign, locale: locale === "ar" ? campaign : normalizeSeoFields(firstDoc(translationResult)) };
  } catch (err) {
    console.error("getProjectSeo failed:", err);
    return { campaign: {}, locale: {} };
  }
}

/**
 * How many settled donations a project has received  the same count the
 * campaign API and dashboard show (a paid donation, not a pending one).
 */
export async function getProjectDonorCount(projectId: string): Promise<number> {
  try {
    return await prisma.donationItem.count({ where: { campaignId: projectId, donation: PAID_DONATION_FILTER } });
  } catch (err) {
    console.error("getProjectDonorCount failed:", err);
    return 0;
  }
}

/**
 * Donors' public messages on a project, newest first. Only the first name
 * and avatar are exposed  never an email.
 */
export interface MinbarProjectComment {
  id: string;
  text: string;
  name: string;
  image: string | null;
  createdAt: string;
}

export async function listProjectComments(projectId: string, take = 30): Promise<MinbarProjectComment[]> {
  try {
    const rows = await prisma.comment.findMany({
      where: { campaignId: projectId },
      select: { id: true, text: true, createdAt: true, user: { select: { name: true, image: true } } },
      orderBy: { createdAt: "desc" },
      take,
    });
    return rows.map((row) => ({
      id: row.id,
      text: row.text,
      name: (row.user?.name ?? "").trim().split(/\s+/)[0] ?? "",
      image: row.user?.image ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  } catch (err) {
    console.error("listProjectComments failed:", err);
    return [];
  }
}

/**
 * Field updates published against a project, newest first.
 *
 * The detail page's "Updates" tab renders these as a dated timeline. An empty
 * list hides the tab rather than showing an empty one  the handoff is explicit
 * that reports appear only once approved and linked to the project.
 */
export interface MinbarProjectUpdate {
  id: string;
  title: string;
  text: string;
  image: string | null;
  /** A YouTube / Vimeo / Facebook link or an uploaded video file. */
  videoUrl: string | null;
  createdAt: string;
}

export async function listProjectUpdates(
  projectId: string,
  locale: string
): Promise<MinbarProjectUpdate[]> {
  const rows = await prisma.update.findMany({
    where: { campaignId: projectId },
    select: { id: true, title: true, description: true, image: true, videoUrl: true, createdAt: true, translations: { where: translationLocaleWhere(locale), select: { locale: true, title: true, description: true } } },
    orderBy: { createdAt: "desc" },
  });
  const videos = await prisma.video.findMany({
    where: { OR: [{ type: "ACHIEVEMENT", campaignIds: { has: projectId } }, ...(rows.length ? [{ sourceUpdateId: { in: rows.map(row => row.id) } }] : [])] },
    select: { id: true, sourceUpdateId: true, campaignIds: true, type: true, isActive: true, localeFilter: true, title: true, description: true, thumbnail: true, url: true, youtubeId: true, startSeconds: true, createdAt: true, translations: { where: translationLocaleWhere(locale), select: { locale: true, title: true, description: true } } },
    orderBy: [{ order: "asc" }, { createdAt: "desc" }],
  });
  const canonicalUpdates = new Set(videos.map(video => video.sourceUpdateId).filter(Boolean));
  const visibleVideos = videos.filter(video => video.type === "ACHIEVEMENT" && video.isActive && video.campaignIds.includes(projectId) && (!video.localeFilter.length || video.localeFilter.includes(locale)));
  const canonicalSources = new Set(visibleVideos.map(video => describeVideoSource(video).watchUrl));
  const updates = rows.filter(row => !canonicalUpdates.has(row.id) && (!row.videoUrl || !canonicalSources.has(describeVideoSource({ url: row.videoUrl }).watchUrl))).map(row => {
    const translation = pickTranslation(row.translations, locale);
    return { id: row.id, title: translation?.title || row.title, text: translation?.description || row.description, image: row.image, videoUrl: row.videoUrl, createdAt: row.createdAt.toISOString() };
  });
  return [...visibleVideos.map(video => {
    const translation = pickTranslation(video.translations, locale);
    return { id: video.id, title: translation?.title || video.title, text: translation?.description ?? video.description ?? "", image: video.thumbnail, videoUrl: describeVideoSource(video).watchUrl, createdAt: video.createdAt.toISOString() };
  }), ...updates];
}

/**
 * Other projects to show beneath a detail page.
 *
 * Same region first  a donor reading about Gaza food parcels is far more
 * likely to give to another Gaza project than to a random one  then anything
 * else to fill the row.
 */
export async function listRelatedProjects(
  project: MinbarProject,
  locale: string,
  count = 3
): Promise<MinbarProject[]> {
  const [all, programmeIds] = await Promise.all([
    listProjects(locale),
    project.baseSlug === "al-quds-home-restoration" ? getRestorationProgrammeProjectIds() : Promise.resolve(undefined),
  ]);
  if (programmeIds !== undefined) return selectProgrammeRelatedProjects(all, programmeIds, project.id);
  const others = all.filter((p) => p.slug !== project.slug);
  const sameRegion = others.filter((p) => p.region && p.region === project.region);
  const rest = others.filter((p) => !p.region || p.region !== project.region);
  return [...sameRegion, ...rest].slice(0, count);
}

/** Projects grouped by region, in the order the design's pickers use. */
export async function listProjectsByRegion(
  locale: string
): Promise<Array<{ region: string; label: string; items: MinbarProject[] }>> {
  const projects = await listProjects(locale);
  const groups = new Map<string, { region: string; label: string; items: MinbarProject[] }>();

  for (const project of projects) {
    const key = project.region ?? "global";
    const existing = groups.get(key);
    if (existing) existing.items.push(project);
    else groups.set(key, { region: key, label: project.regionLabel ?? key, items: [project] });
  }

  return [...groups.values()];
}

/**
 * The hero carousel's slides, from the CMS.
 *
 * `Minbar/المشاريع.dc.html` derives its carousel from the project list. The
 * site has a `Slide` model the dashboard already curates for exactly this  an
 * editor picks the images, the wording and where each one leads  so the
 * carousel reads that instead, and falls back to the newest projects when no
 * slide is published rather than showing an empty hero.
 */
export interface MinbarSlide {
  id: string;
  title: string;
  image: string | null;
  /** Where the slide leads. Empty when the editor set no link. */
  href: string;
}

async function readSlides(locale: string): Promise<MinbarSlide[]> {
  try {
    const rows = await prisma.slide.findMany({
      where: { isActive: true },
      orderBy: { order: "asc" },
      select: {
        id: true,
        title: true,
        image: true,
        buttonLink: true,
        showButton: true,
        translations: {
          where: translationLocaleWhere(locale),
          take: 2,
          select: { locale: true, title: true },
        },
      },
    });

    return rows.map((row) => {
      const t = pickTranslation(row.translations, locale);
      return {
        id: row.id,
        title: t?.title || row.title,
        image: row.image || null,
        /* A slide with its button switched off is still a slide; it just does
           not carry a destination. */
        href: row.showButton ? (row.buttonLink ?? "") : "",
      };
    });
  } catch (err) {
    console.error("listSlides failed:", err);
    return [];
  }
}

const cachedSlides = memoTtl("slides", 60_000, readSlides);
/** Cached for a minute (see `memoTtl`): the projects page reads it on every visit. */
export async function listSlides(locale: string): Promise<MinbarSlide[]> {
  return cachedSlides(locale);
}
