import { hasText } from "@/lib/content-editor/contracts";
import { filterManagedPageSitemap } from "@/lib/content-editor/page-seo-sitemap";
import { prisma } from "@/lib/prisma";
import { SITE_URL, LOCALES } from "@/lib/seo";
import { NOINDEX_ROUTES, SLUGS, slugFor, type MinbarRoute } from "@/lib/minbar/routes";

/**
 * Sharded sitemap.
 *
 * One document for this site runs to ~20 MB: 19 locales across ~420 entities is
 * roughly 8,000 <url> blocks, and each block carries a reciprocal <xhtml:link>
 * for every locale  Google requires each language version to list all the
 * others, including itself, so the cost is quadratic in locale count. Vercel
 * refuses to prerender any response over 19.07 MB (FALLBACK_BODY_TOO_LARGE),
 * which that comfortably exceeded.
 *
 * So the document is split, and /sitemap.xml became a sitemap index pointing at
 * the shards. Shards are capped by ENTITY count rather than URL count: one
 * entity always expands to LOCALES.length URLs whose alternates reference each
 * other, and splitting that set across files would break the annotation.
 */

/** 100 entities -> ~1,900 <url> blocks -> roughly 5 MB, a wide margin. */
const SHARD_SIZE = 100;
const CAMPAIGN_SITEMAP_WHERE = { isActive: true, OR: [{ isDeleted: false }, { isDeleted: { isSet: false } }] };
const CATEGORY_SITEMAP_WHERE = { AND: [{ OR: [{ pageTemplate: null }, { pageTemplate: "" }, { pageTemplate: { isSet: false } }] }, { OR: [{ isActive: true }, { isActive: null }, { isActive: { isSet: false } }] }] };

export type SitemapEntry = {
  loc: string;
  lastModified: Date;
  changeFrequency: string;
  priority: number;
  alternates: Record<string, string>;
};

/**
 * How often each of the site's own pages changes, and how much it matters.
 * The list of pages itself comes from the route map, so a page added there
 * enters the sitemap without a second edit here; anything not named below
 * gets the default. Detail heads (`projectDetail`, `article`, …) share a slug
 * with their list page and are skipped, as are the per-donor pages.
 */
const ROUTE_WEIGHTS: Partial<Record<MinbarRoute, { changeFrequency: string; priority: number }>> = {
  home: { changeFrequency: "daily", priority: 1.0 },
  projects: { changeFrequency: "daily", priority: 0.9 },
  zakat: { changeFrequency: "weekly", priority: 0.9 },
  waqf: { changeFrequency: "weekly", priority: 0.85 },
  aqsa: { changeFrequency: "weekly", priority: 0.85 },
  jerusalem: { changeFrequency: "weekly", priority: 0.8 },
  recurring: { changeFrequency: "weekly", priority: 0.8 },
  zakatCalculator: { changeFrequency: "monthly", priority: 0.75 },
  reports: { changeFrequency: "weekly", priority: 0.75 },
  news: { changeFrequency: "daily", priority: 0.75 },
  blog: { changeFrequency: "weekly", priority: 0.8 },
  bankAccounts: { changeFrequency: "monthly", priority: 0.75 },
  about: { changeFrequency: "monthly", priority: 0.7 },
  contact: { changeFrequency: "monthly", priority: 0.6 },
  terms: { changeFrequency: "yearly", priority: 0.3 },
  privacy: { changeFrequency: "yearly", priority: 0.3 },
  donationPolicy: { changeFrequency: "yearly", priority: 0.3 },
  cookies: { changeFrequency: "yearly", priority: 0.2 },
  accessibility: { changeFrequency: "yearly", priority: 0.2 },
};
const DEFAULT_WEIGHT = { changeFrequency: "monthly", priority: 0.6 };

/** Routes whose slug is only the head of a dynamic path, listed by their own shard. */
const DETAIL_HEADS: ReadonlySet<MinbarRoute> = new Set<MinbarRoute>(["projectDetail", "reportDetail", "article"]);

const STATIC_PATHS: Array<{ path: string; changeFrequency: string; priority: number }> = [
  ...(Object.keys(SLUGS) as MinbarRoute[])
    // Campaign and super-category detail routes are CMS-owned, not permanently
    // published static pages. Listing them here can leak inactive/404 or noindex
    // editions when a row is unpublished. Their real eligible records are
    // emitted by the campaign or super-category shards instead.
    .filter((route) => !NOINDEX_ROUTES.has(route) && !DETAIL_HEADS.has(route)
      && route !== "restorationProject" && route !== "ibadanProject")
    .map((route) => ({ path: SLUGS[route] ? `/${SLUGS[route]}` : "", ...(ROUTE_WEIGHTS[route] ?? DEFAULT_WEIGHT) })),
  /* Pages from before the Minbar design that still serve and still rank. */
  { path: "/campaigns", changeFrequency: "daily", priority: 0.9 },
  { path: "/bank-transfer", changeFrequency: "monthly", priority: 0.75 },
];

type Translation = { locale: string; slug: string | null };

function pickSlugFor(locale: string, baseSlug: string | null | undefined, translations: Translation[], fallback: string): string {
  // Identical to the public reader's pickLocaleSlug() order, kept inline
  // because the static sitemap fixture tests isolate this module.
  const exact = translations.find((t) => t.locale === locale && t.slug)?.slug;
  if (locale === "ar") return baseSlug || exact || fallback;
  const english = locale === "en" ? null : translations.find((t) => t.locale === "en" && t.slug)?.slug;
  return exact || english || baseSlug || fallback;
}

function staticAlternates(path: string): Record<string, string> {
  const languages: Record<string, string> = {};
  for (const locale of LOCALES) languages[locale] = `${SITE_URL}/${locale}${path}`;
  languages["x-default"] = `${SITE_URL}/ar${path}`;
  return languages;
}

function entityAlternates(
  basePath: string,
  baseSlug: string | null | undefined,
  translations: Translation[],
  fallback: string,
  availableLocales: readonly string[] = LOCALES
): Record<string, string> {
  const url = (loc: string) =>
    `${SITE_URL}/${loc}${basePath}/${encodeURIComponent(
      pickSlugFor(loc, baseSlug, translations, fallback)
    )}`;
  const languages: Record<string, string> = {};
  for (const locale of LOCALES) {
    if (availableLocales.includes(locale)) languages[locale] = url(locale);
  }
  const fallbackUrl = languages.ar || languages.en || Object.values(languages)[0];
  if (fallbackUrl) languages["x-default"] = fallbackUrl;
  return languages;
}

/** Expand one entity into its per-locale URL entries, all sharing one alternates map. */
function expand(
  alternates: Record<string, string>,
  lastModified: Date,
  changeFrequency: string,
  priority: number,
  locales: readonly string[] = LOCALES
): SitemapEntry[] {
  return LOCALES.filter((locale) => locales.includes(locale)).map((locale) => ({
    loc: alternates[locale],
    lastModified,
    changeFrequency,
    priority,
    alternates,
  }));
}

/** A super category lives at `/{locale}/{projects slug}/{slug}`. */
function superCategoryAlternates(slug: string, translations: Translation[] = [], availableLocales: readonly string[] = LOCALES): Record<string, string> {
  const url = (locale: string) =>
    `${SITE_URL}/${locale}/${encodeURIComponent(slugFor("projectDetail", locale))}/${encodeURIComponent(pickSlugFor(locale, slug, translations, slug))}`;
  const languages: Record<string, string> = {};
  for (const locale of LOCALES) if (availableLocales.includes(locale)) languages[locale] = url(locale);
  const fallback = languages.ar || languages.en || Object.values(languages)[0];
  if (fallback) languages["x-default"] = fallback;
  return languages;
}

/** Shard ids in index order. Groups with no rows contribute no shard. */
export async function listShardIds(): Promise<string[]> {
  const ids = ["static"];
  try {
    const [campaigns, categories, posts] = await Promise.all([
      prisma.campaign.count({ where: CAMPAIGN_SITEMAP_WHERE }),
      prisma.category.count({ where: CATEGORY_SITEMAP_WHERE }),
      prisma.post.count({ where: { published: true } }),
    ]);
    const push = (name: string, total: number) => {
      for (let i = 0; i * SHARD_SIZE < total; i++) ids.push(`${name}-${i}`);
    };
    push("campaigns", campaigns);
    push("categories", categories);
    push("posts", posts);
  } catch {
    // A database blip must not take the whole sitemap down; the static shard
    // still describes the pages that do not depend on content rows.
  }
  return ids;
}

/** Entries for one shard, or null when the id names no shard we publish. */
export async function buildShard(id: string): Promise<SitemapEntry[] | null> {
  if (id === "static") {
    const now = new Date();
    const statics = STATIC_PATHS.flatMap((s) => expand(staticAlternates(s.path), now, s.changeFrequency, s.priority));

    /* The Ramadan landing and gift pages live at bare slugs outside the route
       map. They are listed only while their dashboard switch is on, because a
       switched-off page answers noindex. */
    let switched: SitemapEntry[] = [];
    try {
      const [{ publicRamadanLandingSettings }, { publicGiftSettings }] = await Promise.all([
        import("@/lib/minbar/ramadan-landing-settings-service"),
        import("@/lib/minbar/gift-settings-service"),
      ]);
      const [landing, gift] = await Promise.all([publicRamadanLandingSettings(), publicGiftSettings()]);
      if (landing.enabled) switched.push(...expand(staticAlternates("/ramadan"), now, "weekly", 0.8));
      if (gift.enabled) switched.push(...expand(staticAlternates("/gift"), now, "weekly", 0.7));
    } catch {
      switched = [];
    }

    /* Super categories are whole programme pages and there are only a handful,
       so they ride in the static shard rather than earning one of their own. */
    let supers: SitemapEntry[] = [];
    try {
      const rows = await prisma.superCategory.findMany({
        where: { isActive: true },
        select: { slug: true, title: true, updatedAt: true, intro: true, seoNoIndex: true, translations: { select: { locale: true, slug: true, title: true, intro: true, seoNoIndex: true } } },
        orderBy: { order: "asc" },
      });
      supers = rows.flatMap((row) => {
        const available = [...(row.seoNoIndex === "true" || !hasText(row.title) ? [] : ["ar"]), ...row.translations.filter((entry) => entry.seoNoIndex !== "true" && hasText(entry.title) && (!hasText(row.intro) || hasText(entry.intro))).map((entry) => entry.locale)];
        return expand(superCategoryAlternates(row.slug, row.translations, available), row.updatedAt, "weekly", 0.85, available);
      });
    } catch {
      // Same reasoning as listShardIds: a database blip must not empty the shard.
    }

    /* A programme the route map names (`ibadanProject`) is also a super
       category row; one listing per URL. */
    const seen = new Set<string>();
    const entries = [...supers, ...switched, ...statics].filter((entry) => !seen.has(entry.loc) && seen.add(entry.loc));
    try {
      return filterManagedPageSitemap(entries, await prisma.managedPageSeo.findMany({ select: { key: true, overrides: true } }), SITE_URL);
    } catch { return entries; }
  }

  const match = /^(campaigns|categories|posts)-(\d+)$/.exec(id);
  if (!match) return null;
  const [, group, indexRaw] = match;
  const skip = Number(indexRaw) * SHARD_SIZE;

  if (group === "campaigns") {
    const rows = await prisma.campaign.findMany({
      where: CAMPAIGN_SITEMAP_WHERE,
      select: { id: true, slug: true, title: true, description: true, updatedAt: true, seoNoIndex: true, translations: { select: { locale: true, slug: true, title: true, description: true, seoNoIndex: true } } },
      orderBy: { updatedAt: "desc" },
      skip,
      take: SHARD_SIZE,
    });
    return rows.flatMap((c) => {
      const availableLocales = Array.from(new Set([
        ...(c.seoNoIndex === "true" || !hasText(c.title) || !hasText(c.description) ? [] : ["ar"]),
        ...c.translations
          .filter((translation) => translation.seoNoIndex !== "true" && hasText(translation.title) && hasText(translation.description))
          .map((translation) => translation.locale),
      ]));
      const alternates = entityAlternates("/" + slugFor("projectDetail", "ar"), c.slug, c.translations, c.id, availableLocales);
      return expand(alternates, c.updatedAt, "weekly", 0.85, availableLocales);
    });
  }

  if (group === "categories") {
    /* A category bound to one of the site's own pages 301s there, and that
       page is already in the static shard. */
    const rows = await prisma.category.findMany({
      where: CATEGORY_SITEMAP_WHERE,
      select: { id: true, slug: true, name: true, description: true, seoNoIndex: true, translations: { select: { locale: true, slug: true, name: true, description: true, seoNoIndex: true } } },
      orderBy: { id: "asc" },
      skip,
      take: SHARD_SIZE,
    });
    const now = new Date();
    return rows.flatMap((c) => {
      const availableLocales = Array.from(new Set([
        ...(c.seoNoIndex === "true" || (c.name !== undefined && !hasText(c.name)) ? [] : ["ar"]),
        ...c.translations
          .filter((translation) => translation.seoNoIndex !== "true" && hasText(translation.name) && (!hasText(c.description) || hasText(translation.description)))
          .map((translation) => translation.locale),
      ]));
      const alternates = entityAlternates("/category", c.slug, c.translations, c.id, availableLocales);
      return expand(alternates, now, "weekly", 0.7, availableLocales);
    });
  }

  const rows = await prisma.post.findMany({
    where: { published: true },
    select: {
      id: true,
      slug: true,
      updatedAt: true,
      title: true,
      content: true,
      seoNoIndex: true,
      translations: { select: { locale: true, slug: true, title: true, content: true, seoNoIndex: true } },
    },
    orderBy: { updatedAt: "desc" },
    skip,
    take: SHARD_SIZE,
  });
  return rows.flatMap((p) => {
    const availableLocales = Array.from(
      new Set([
        ...(p.seoNoIndex === "true" || !hasText(p.title) || !hasText(p.content) ? [] : ["ar"]),
        ...p.translations
          .filter((translation) => translation.seoNoIndex !== "true" && hasText(translation.title) && hasText(translation.content))
          .map((translation) => translation.locale),
      ])
    );
    const alternates = entityAlternates(
      "/blog",
      p.slug,
      p.translations,
      p.id,
      availableLocales
    );
    return expand(alternates, p.updatedAt, "monthly", 0.65, availableLocales);
  });
}

const xmlEscape = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function renderUrlset(entries: SitemapEntry[]): string {
  const parts: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
  ];
  for (const e of entries) {
    parts.push("<url>");
    parts.push(`<loc>${xmlEscape(e.loc)}</loc>`);
    parts.push(`<lastmod>${e.lastModified.toISOString()}</lastmod>`);
    parts.push(`<changefreq>${e.changeFrequency}</changefreq>`);
    parts.push(`<priority>${e.priority}</priority>`);
    for (const [hreflang, href] of Object.entries(e.alternates)) {
      parts.push(`<xhtml:link rel="alternate" hreflang="${xmlEscape(hreflang)}" href="${xmlEscape(href)}"/>`);
    }
    parts.push("</url>");
  }
  parts.push("</urlset>");
  return parts.join("\n");
}

export function renderIndex(shardIds: string[], lastModified: Date): string {
  const parts: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];
  for (const id of shardIds) {
    parts.push("<sitemap>");
    parts.push(`<loc>${xmlEscape(`${SITE_URL}/sitemap/${id}.xml`)}</loc>`);
    parts.push(`<lastmod>${lastModified.toISOString()}</lastmod>`);
    parts.push("</sitemap>");
  }
  parts.push("</sitemapindex>");
  return parts.join("\n");
}
