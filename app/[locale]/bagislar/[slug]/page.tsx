import { messagesFor } from "@/i18n/locale-messages";
import type { Metadata } from "next";
import { cache } from "react";
import { notFound, permanentRedirect } from "next/navigation";
import { SITE_URL, buildPageMetadata, buildLocalizedAlternates, clipSeoDescription } from "@/lib/seo";
import {
  getProject,
  getProjectSeo,
} from "@/lib/minbar/projects";
import { getProjectPageContent } from "@/lib/minbar/project-page-content";
import { miaPath, slugFor } from "@/lib/minbar/routes";
import MinbarMessages from "@/components/minbar/MinbarMessages";
import ProjectDetail from "@/components/minbar/projects/ProjectDetail";
import SuperCategoryPage from "@/components/minbar/projects/SuperCategoryPage";
import { getSuperCategory } from "@/lib/minbar/super-category";
import PageBanners from "@/components/minbar/banners/PageBanners";
import { applyEditorialSeo,readPublicEditorialSeo,readPublicEditorialUrls } from '@/lib/content-editor/public-seo';
import { EditorialFaq } from '@/components/content/EditorialFaq';
import { withIncomingQuery, type IncomingSearchParams } from '@/lib/minbar/redirect-query';
import { jsonLdString } from "@/lib/seo/json-ld";

interface Props {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<IncomingSearchParams>;
}

/** The page's own namespaces, on top of the shell bundle. */
const NAMESPACES = ["projects", "cart", "homepage", "quran", "ProjectExtras", "Gift"] as const;

// Metadata and page rendering share these public lookups within one render
// request only. Do not retain project visibility/translation data across requests.
const projectForRequest = cache((key: string, locale: string) => getProject(key, locale));
const superCategoryForRequest = cache((key: string, locale: string) => getSuperCategory(key, locale));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const key = decodeURIComponent(slug);

  /* A super category owns this slug ahead of any campaign  the programme
     pages live under /projects/<slug> and are rows, not files. */
  // Start the project lookup now, alongside the programme check: each database round trip
  // is ~130 ms away, so waiting for one before starting the other costs a full trip.
  // A programme still owns the slug first; then this result is simply not used.
  const projectLookup = projectForRequest(key, locale);
  projectLookup.catch(() => undefined);
  const superCategory = await superCategoryForRequest(key, locale);
  if (superCategory) {
    return applyEditorialSeo(buildPageMetadata(locale, {
      title: superCategory.metaTitle || superCategory.title,
      description: (superCategory.metaDescription || superCategory.intro || superCategory.subtitle),
      path: `/${slugFor("projectDetail", locale)}/${superCategory.slug}`,
      image: superCategory.heroImage || undefined,
      imageAlt: superCategory.imageAlt,
      alternates: buildLocalizedAlternates({ basePath: "/" + slugFor("projectDetail", locale), baseSlug: superCategory.baseSlug || superCategory.slug, translations: superCategory.localizations, fallback: superCategory.id, currentLocale: locale, availableLocales: superCategory.availableLocales }),
      robots: superCategory.availableLocales?.includes(locale) === false ? { index: false, follow: true } : undefined,
    }),await readPublicEditorialSeo('super-categories',key,locale));
  }

  const project = await projectLookup;
  // An unpublished or missing project must not produce indexable metadata 
  // `PRODUCTION_SEO_CONTRACT.md` requires a real 404, not a soft one.
  if (!project) return { title: "", robots: { index: false, follow: false } };

  /* What the admin set on the campaign's SEO page wins, for this language;
     then the localised title, description and cover. A campaign-level OG
     image is the last resort for the picture only  another language's title
     would be wrong here. */
  const [seo, urls, editorialSeo] = await Promise.all([
    getProjectSeo(project.id, locale),
    readPublicEditorialUrls("campaigns", project.id),
    readPublicEditorialSeo("campaigns", project.id, locale),
  ]);
  const title = seo.locale.seoTitle || project.title;
  const meta = buildPageMetadata(locale, {
    title,
    imageAlt: project.imageAlt,
    description: seo.locale.seoDescription || project.text,
    path: `/${slugFor("projectDetail", locale)}/${project.slug}`,
    alternates: urls ? buildLocalizedAlternates({ basePath: "/" + slugFor("projectDetail", locale), ...urls, fallback: project.id, currentLocale: locale }) : undefined,
    robots: !urls?.availableLocales.includes(locale) ? { index: false, follow: true } : undefined,
    image: seo.locale.ogImage || project.image || seo.campaign.ogImage || undefined,
    type: "article",
  });
  const ogTitle = seo.locale.ogTitle;
  const ogDescription = seo.locale.ogDescription ? clipSeoDescription(seo.locale.ogDescription, locale, 200) : null;
  if (ogTitle || ogDescription) {
    meta.openGraph = { ...meta.openGraph, ...(ogTitle ? { title: ogTitle } : {}), ...(ogDescription ? { description: ogDescription } : {}) };
    meta.twitter = { ...meta.twitter, ...(ogTitle ? { title: ogTitle } : {}), ...(ogDescription ? { description: ogDescription } : {}) };
  }
  return applyEditorialSeo(meta, editorialSeo);
}

/**
 * Project detail  ported from `Minbar/تفاصيل مشروع.dc.html`.
 *
 * Everything is read on the server: this page is indexable, and its copy,
 * figures and breadcrumb all have to be in the first response.
 */
export default async function ProjectPage({ params, searchParams }: Props) {
  const [{ locale, slug }, query] = await Promise.all([params, searchParams]);
  const key = decodeURIComponent(slug);

  // Start the project lookup now, alongside the programme check: each database round trip
  // is ~130 ms away, so waiting for one before starting the other costs a full trip.
  // A programme still owns the slug first; then this result is simply not used.
  const projectLookup = projectForRequest(key, locale);
  projectLookup.catch(() => undefined);
  const superCategory = await superCategoryForRequest(key, locale);
  if (superCategory) {
    if (key !== superCategory.slug) permanentRedirect(withIncomingQuery(miaPath("projectDetail", locale, encodeURIComponent(superCategory.slug)), query));
    return (
      <MinbarMessages locale={locale} namespaces={NAMESPACES}>
        <PageBanners locale={locale} page="projectDetail" slot="top" />
        <SuperCategoryPage page={superCategory} />
        <EditorialFaq kind="super-categories" contentKey={key} locale={locale}/>
        <PageBanners locale={locale} page="projectDetail" slot="bottom" />
      </MinbarMessages>
    );
  }

  const project = await projectLookup;
  if (!project) notFound();
  if (project.redirectedFrom) {
    permanentRedirect(withIncomingQuery(
      miaPath("projectDetail", locale, encodeURIComponent(project.slug)),
      query,
    ));
  }

  const { updates, related, donorCount, comments, gallery } = await getProjectPageContent(project, locale);

  const navigation = messagesFor(locale).navigation as Record<string, string>;
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: navigation.home, item: `${SITE_URL}${miaPath("home", locale)}` },
      { "@type": "ListItem", position: 2, name: navigation.projects, item: `${SITE_URL}${miaPath("projects", locale)}` },
      { "@type": "ListItem", position: 3, name: project.title, item: `${SITE_URL}${miaPath("projectDetail", locale, project.slug)}` },
    ],
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(breadcrumb) }} />
      <MinbarMessages locale={locale} namespaces={NAMESPACES}>
        <PageBanners locale={locale} page="projectDetail" slot="top" />
        <ProjectDetail project={project} updates={updates} gallery={gallery} related={related} donorCount={donorCount} comments={comments} />
        <EditorialFaq kind="campaigns" contentKey={project.id} locale={locale}/>
        <PageBanners locale={locale} page="projectDetail" slot="bottom" />
      </MinbarMessages>
    </>
  );
}

