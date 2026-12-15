import { listProjectFilters } from "@/lib/minbar/project-filters";
import { buildManagedPageMetadata } from "@/lib/content-editor/page-seo";
import type { Metadata } from "next";
import { LOCALE_SEO } from "@/lib/seo";
import type { Locale } from "@/lib/seo";
import { listProjects, listProjectsPage, listProjectCategoryIndex, listSlides } from "@/lib/minbar/projects";
import { slugFor } from "@/lib/minbar/routes";
import MinbarMessages from "@/components/minbar/MinbarMessages";
import ProjectsPage from "@/components/minbar/projects/ProjectsPage";
import { PAGE_SIZE } from "@/lib/minbar/project-page-size";
import type { ProjectSlide } from "@/components/minbar/projects/ProjectsHero";
import PageBanners from "@/components/minbar/banners/PageBanners";
import { publicRamadanSettings } from "@/lib/minbar/ramadan-settings-service";
import { RamadanHomeBanner } from "@/components/minbar/ramadan/RamadanHome";
import { withLatn } from "@/lib/i18n/latn";

interface Props {
  params: Promise<{ locale: string }>;
}

/** The page's own namespaces, on top of the shell bundle. */
const NAMESPACES = ["projects", "homepage", "quran"] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const seo = LOCALE_SEO[locale as Locale] ?? LOCALE_SEO.en;
  return buildManagedPageMetadata("projects", locale, {
    title: seo.campaigns.title,
    description: seo.campaigns.description,
    path: `/${slugFor("projects", locale)}`,
    keywords: seo.keywords,
  });
}

/**
 * Projects catalogue  ported from `Minbar/المشاريع.dc.html`.
 *
 * Rendered on the server so the first page of projects is in the first
 * response: `PRODUCTION_SEO_CONTRACT.md` marks this page and its detail pages
 * as indexable, and a client-only fetch would leave the copy out of the
 * index. Only the first `PAGE_SIZE` cards are fetched here  every published
 * project used to load on every visit regardless of how far anyone actually
 * scrolled; `ProjectsPage` now fetches further pages itself
 * (`/api/minbar/projects/page`) as the reader scrolls or changes the category
 * filter. Filter-chip counts still cover every published project, but from a
 * lightweight id/category index (`listProjectCategoryIndex`), not the full
 * card data (images, pricing, description, ...) those counts never needed.
 */
export default async function Projects({ params }: Props) {
  const { locale } = await params;
  const [firstPage, categoryIndex, curated, ramadan] = await Promise.all([
    listProjectsPage(locale, { limit: PAGE_SIZE }),
    listProjectCategoryIndex(),
    listSlides(locale),
    publicRamadanSettings().catch(() => null),
  ]);

  const filters = await listProjectFilters(locale, categoryIndex);

  // Its own switch (dashboard  جدولة رمضان  "إظهار بنر جدولة رمضان أعلى صفحة
  // المشاريع"): the service itself must be on, and this page's own toggle on.
  // (2026-12-12 fix: this used to read the homepage's own banner toggle, which
  // is a different field  the projects-page banner could never show on its
  // own, only by chance when the homepage banner was also on. That toggle has
  // since been removed from the homepage entirely, so this page now reads only
  // `campaignsBanner`, its dedicated field.)
  const showRamadanBanner = Boolean(ramadan?.enabled && ramadan.campaignsBanner);
  const ramadanProps = ramadan ? (() => {
    const [y, m, d] = ramadan.startDate.split("-").map(Number), start = Date.UTC(y, m - 1, d);
    const today = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Istanbul" }));
    const daysLeft = Math.ceil((start - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000);
    return { locale, hijriYear: ramadan.hijriYear, daysLeft, startDate: ramadan.startDate, startLabel: new Intl.DateTimeFormat(withLatn(locale), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(start)) };
  })() : null;

  /* The carousel is the one the dashboard curates  an editor picks the
     images, the wording and where each slide leads. With none published it
     falls back to the highest-priority projects that have imagery: a slide
     with no photograph is a dark rectangle, which is worse than one slide
     fewer. A small bounded fetch (not the whole catalogue) is enough to find
     four with a photo. */
  // Its own switch too (dashboard  جدولة رمضان  "إظهار كاروسيل صور
  // المشاريع"): lets an admin hide this carousel entirely, e.g. while the
  // Ramadan banner above is on, so the two don't stack. Defaults to on and is
  // independent of the Ramadan service being enabled at all.
  const projectsHeroEnabled = ramadan?.projectsHeroEnabled !== false;
  const slides: ProjectSlide[] = !projectsHeroEnabled
    ? []
    : curated.length
    ? curated
        .filter((slide) => slide.image)
        .map((slide) => ({ title: slide.title, image: slide.image, href: slide.href || "#all" }))
    : (await listProjects(locale, 8))
        .filter((p) => p.image)
        .slice(0, 4)
        .map((p) => ({ title: p.title, image: p.image, href: "#all" }));

  return (
    <MinbarMessages locale={locale} namespaces={showRamadanBanner ? [...NAMESPACES, "ramadan"] : NAMESPACES}>
        {showRamadanBanner && ramadanProps ? <RamadanHomeBanner {...ramadanProps} /> : null}
        <PageBanners locale={locale} page="projects" slot="top" />
      <ProjectsPage
        locale={locale}
        initialProjects={firstPage.items}
        initialHasMore={firstPage.hasMore}
        slides={slides}
        filters={filters}
        totalCount={categoryIndex.length}
      />
      <PageBanners locale={locale} page="projects" slot="bottom" />
    </MinbarMessages>
  );
}
