"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import axios from "axios";
import { publicProjectFilters, type ProjectFilterOption } from "@/lib/minbar/project-filter-options";
import type { MinbarProject } from "@/lib/minbar/projects";
import ProjectDonateCard from "@/components/minbar/ProjectDonateCard";
import { NoResults } from "@/components/minbar/states/ContentStates";
import ZakatBanner from "@/components/minbar/banners/ZakatBanner";
import TravelBanner from "@/components/minbar/banners/TravelBanner";
import IbadanBanner from "@/components/minbar/banners/IbadanBanner";
import CategoryIcon from "./CategoryIcons";
import ProjectsHero, { type ProjectSlide } from "./ProjectsHero";
import { PAGE_SIZE } from "@/lib/minbar/project-page-size";

/**
 * Projects catalogue  ported from `Minbar/المشاريع.dc.html`.
 *
 * A hero carousel, a row of category filter chips, and a responsive grid of the
 * site's project card that grows as the reader scrolls: a sentinel below the
 * grid appends the next page when it comes within a screen of the viewport,
 * so the catalogue reads as one continuous list. A "load more" button stays
 * under the grid for whoever the observer does not reach  a keyboard user
 * tabbing past the cards, a browser without IntersectionObserver  and is the
 * accessible name of what the scroll is doing.
 *
 * Pages come from `/api/minbar/projects/page` rather than slicing an
 * in-memory array: every published project used to load on first paint
 * regardless of how far anyone scrolled (`app/[locale]/bagislar/page.tsx`
 * used to call `listProjects(locale)` with no limit at all). The server
 * still renders the first page (`initialProjects`/`initialHasMore`) so first
 * paint and indexing are unchanged; everything past it is fetched here. A
 * small per-category cache (`pagesRef`) means flipping between filters the
 * reader already visited this session is instant, never a re-fetch.
 *
 * Filters compare category **ids**, never displayed labels: comparing labels
 * detaches the filter from its state the moment the labels are translated (the
 * same trap the handoff calls out for the FAQ and frequency chips).
 *
 * Regional chips filter the published pool. Giving programmes link to their
 * locale's dedicated page; they must not look like empty category filters, so
 * they sit on their own row with an outbound arrow. Major projects / campaigns
 * link to their own page and are set apart in gold.
 */

const ALL_KEY = "all";
/* The filter lives in the address bar so a chosen category can be shared and
   reopened; the page itself never changes route. */
const CATEGORY_PARAM = "category";

export interface ProjectsPageProps {
  locale: string;
  initialProjects: MinbarProject[];
  initialHasMore: boolean;
  slides: ProjectSlide[];
  filters: ProjectFilterOption[];
  /** Every published project, whatever category it's filed under (or none)
   * the "all" chip's own count, which can't be recovered from the category
   * filters alone (a project in zero categories is in none of their
   * `projectIds`). */
  totalCount: number;
}

type CategoryPage = { items: MinbarProject[]; hasMore: boolean };

export default function ProjectsPage({ locale, initialProjects, initialHasMore, slides, filters, totalCount }: ProjectsPageProps) {
  const tCommon = useTranslations("common");
  const tPageTitle = useTranslations("navigation");
  const tSystem = useTranslations("system");
  const tNavigation = useTranslations("projects.catalogueNavigation");

  const [category, setCategory] = useState(ALL_KEY);
  const [page, setPage] = useState<CategoryPage>({ items: initialProjects, hasMore: initialHasMore });
  const [loading, setLoading] = useState(false);

  /* Keeps every category the reader has already loaded this visit, so
     switching back to one is instant. Seeded with the server's own first
     page for "all"  never re-fetched just to go back to where we started. */
  const pagesRef = useRef<Map<string, CategoryPage>>(new Map([[ALL_KEY, { items: initialProjects, hasMore: initialHasMore }]]));
  /* Guards against a slow response for a filter the reader has since left
     (switched again, or this component unmounted) overwriting newer state. */
  const requestIdRef = useRef(0);

  const categories: ProjectFilterOption[] = useMemo(() => [{ key: ALL_KEY, id: ALL_KEY, kind: "category", slug: ALL_KEY, order: -1, name: tSystem("allFilter"), icon: "layout-grid", projectIds: new Array(totalCount).fill("") }, ...publicProjectFilters(filters, Object.fromEntries(["gaza", "aqsa", "jerusalem", "zakat", "waqf", "restoration", "recurring"].map(key => [key, tNavigation(key)])))], [filters, totalCount, tSystem, tNavigation]);

  const categoryIdFor = useCallback((key: string): string | undefined => {
    if (key === ALL_KEY) return undefined;
    return filters.find(option => option.key === key)?.id;
  }, [filters]);

  const fetchPage = useCallback(async (key: string, offset: number): Promise<CategoryPage> => {
    const categoryId = categoryIdFor(key);
    const { data } = await axios.get<{ items: MinbarProject[]; hasMore: boolean }>("/api/minbar/projects/page", {
      params: { locale, limit: PAGE_SIZE, offset, ...(categoryId ? { category: categoryId } : {}) },
    });
    return { items: data.items, hasMore: data.hasMore };
  }, [locale, categoryIdFor]);

  const selectCategory = useCallback((key: string) => {
    setCategory(key);
    // Bump this on every switch, cache hit or not: it's what tells an
    // in-flight request from a category left a moment ago that it's been
    // superseded. Skipping the bump on a cache hit (switching back to a
    // category already loaded while another one is still fetching) left
    // that older fetch's requestId matching the current one, so it could
    // still land after this cached page was shown and overwrite it.
    const requestId = ++requestIdRef.current;
    const cached = pagesRef.current.get(key);
    if (cached) {
      setPage(cached);
      // Bumping requestId above means a still-in-flight fetch from whatever was
      // selected before this (if any) no longer matches requestIdRef.current, so
      // its own `finally` block's setLoading(false) is now a no-op: nothing else
      // would clear `loading`, leaving it stuck true and loadMore() refusing to
      // run for a category that isn't actually loading anything.
      setLoading(false);
      return;
    }
    setLoading(true);
    fetchPage(key, 0)
      .then((result) => {
        if (requestIdRef.current !== requestId) return; // superseded by a later switch
        pagesRef.current.set(key, result);
        setPage(result);
      })
      .catch((err) => { console.error("Failed to load projects page", err); })
      .finally(() => { if (requestIdRef.current === requestId) setLoading(false); });
  }, [fetchPage]);

  const loadMore = useCallback(() => {
    if (loading || !page.hasMore) return;
    setLoading(true);
    const requestId = ++requestIdRef.current;
    fetchPage(category, page.items.length)
      .then((result) => {
        if (requestIdRef.current !== requestId) return;
        const merged: CategoryPage = { items: [...page.items, ...result.items], hasMore: result.hasMore };
        pagesRef.current.set(category, merged);
        setPage(merged);
      })
      .catch((err) => { console.error("Failed to load more projects", err); })
      .finally(() => { if (requestIdRef.current === requestId) setLoading(false); });
  }, [loading, page, category, fetchPage]);

  /* Which chip the address asks for. The query is what the chips write; the
     hash is the older deep link, still live in addresses already out there and
     still reachable by Back, so both are read here and an address carrying
     either one lands on the same view. */
  const hashMatch = useCallback(() => {
    let hash: string; try { hash = decodeURIComponent(window.location.hash.slice(1)); } catch { return undefined; }
    if (!hash) return undefined;
    return filters.find(option => option.slug === hash || option.slug === `region-${hash}` || option.key === hash || option.hashes?.includes(hash));
  }, [filters]);

  const filterKeyFromUrl = useCallback(() => {
    const slug = new URLSearchParams(window.location.search).get(CATEGORY_PARAM);
    if (slug) return filters.find(option => option.kind === "category" && option.slug === slug)?.key ?? ALL_KEY;
    /* A hash belonging to a page of its own is not a filter: at arrival it
       redirects, and on Back a redirect would throw the visitor forward again
       to the page they just left. */
    const match = hashMatch();
    return match && !match.href ? match.key : ALL_KEY;
  }, [filters, hashMatch]);

  /* Opening a shared link, and Back and Forward between chips. The chips write
     the address bar without navigating, so nothing else would bring the list
     back in step with it. */
  useEffect(() => {
    const onPop = () => { selectCategory(filterKeyFromUrl()); };
    window.addEventListener("popstate", onPop);
    return () => { window.removeEventListener("popstate", onPop); };
  }, [filterKeyFromUrl, selectCategory]);

  useEffect(() => {
    /* A category in the address bar wins: it is the view the visitor asked for.
       The hash below is the older deep link, kept for addresses already out. */
    if (new URLSearchParams(window.location.search).get(CATEGORY_PARAM)) { selectCategory(filterKeyFromUrl()); return; }
    const match = hashMatch();
    if (match?.href) {
      const target = new URL(match.href, window.location.origin);
      target.search = window.location.search;
      window.location.replace(target.pathname + target.search);
      return;
    }
    if (match) selectCategory(match.key);
    // Only ever run once, against the page's starting hash  selectCategory
    // intentionally excluded so a later programmatic state change does not
    // re-trigger this redirect-or-switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  /* The next page arrives when the sentinel is a viewport away, before the
     reader reaches the end  the gap they would have scrolled into is already
     filled. The observer is rebuilt whenever the sentinel's presence changes
     (nothing left to load, or a filter switch mounts a fresh one). */
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) loadMore(); },
      { rootMargin: "0px 0px 100% 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [page.hasMore, category, loadMore]);

  /* One bar, three roles: "all" filters in place (segmented); every other
     category goes to its own landing page, which carries the category's own
     hero, wording, FAQ and SEO  the filtered grid showed the same projects at
     an address that never changed, so a reader could not link anyone to it.
     Major projects and campaigns are links to their own page and stand apart
     in gold; the dedicated giving pages are a row of plain links. */
  const regions = categories.filter(c => !c.href);
  const campaigns = categories.filter(c => c.href && c.kind === "programme");
  const pages = categories.filter(c => c.href && c.kind !== "programme");
  /* Picking a category filters this page in place. The address bar follows, so
     the view can be shared and Back returns to the previous chip, but it is
     rewritten rather than navigated to: a Link or router.push to this same
     route would cost a round trip and rebuild a list the browser already has. */
  const writeCategoryToUrl = (slug: string | null) => {
    const url = new URL(window.location.href);
    if (slug) url.searchParams.set(CATEGORY_PARAM, slug);
    else url.searchParams.delete(CATEGORY_PARAM);
    /* The older hash deep link is dropped once a chip has spoken: leaving it
       would have the address naming two different views at once. */
    url.hash = "";
    window.history.pushState(null, "", url.pathname + url.search);
  };
  const chooseCategory = (c: ProjectFilterOption) => {
    selectCategory(c.key);
    writeCategoryToUrl(c.key === ALL_KEY || c.kind !== "category" ? null : c.slug);
  };
  /* Every way back to the full grid clears the address too. Clearing only the
     list would leave the empty category in the bar, so a reload or a shared
     link would reopen the empty view the visitor had just left. */
  const showEverything = () => { selectCategory(ALL_KEY); writeCategoryToUrl(null); };
  const filterButton = (c: ProjectFilterOption, className: string) => (
    <button
      key={c.key}
      type="button"
      data-filter-key={c.key}
      data-cat={category === c.key ? "1" : ""}
      aria-pressed={category === c.key}
      aria-controls="all"
      onClick={() => chooseCategory(c)}
      className={className}
    >
      <span className="proj-ico"><CategoryIcon name={c.icon} /></span>
      {c.name}
      <span className="proj-cat-count" aria-hidden="true">{c.projectIds.length}</span>
    </button>
  );

  return (
    <div className="mia-projects-page" style={{ position: "relative" }}>
      <div
        aria-hidden="true"
        data-aqsa-pattern=""
        style={{
          position: "fixed",
          inset: 0,
          backgroundImage: "url('/minbar/assets/patterns/aqsa-white-pattern.webp')",
          backgroundRepeat: "repeat",
          backgroundSize: "620px 620px",
          opacity: 0.085,
          pointerEvents: "none",
          zIndex: 0,
        }}
      />
      <img
        src="/minbar/assets/aqsa-dome-line.png"
        alt=""
        aria-hidden="true"
        style={{ position: "fixed", left: "50%", top: "74%", transform: "translate(-50%,-50%)", width: "62vw", maxWidth: 900, height: "auto", opacity: 0.1, pointerEvents: "none", zIndex: 0 }}
      />

      <h1 style={{ position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0 }}>{tPageTitle("projects")}</h1>
      <ProjectsHero slides={slides} />

      <section id="project-filters-section" style={{ position: "relative", background: "var(--ivory)", overflow: "hidden" }}>
        <div
          aria-hidden="true"
          data-aqsa-pattern=""
          style={{ position: "absolute", inset: 0, backgroundImage: "url('/minbar/assets/patterns/aqsa-white-pattern.webp')", backgroundRepeat: "repeat", backgroundSize: "520px 520px", opacity: 0.05, pointerEvents: "none" }}
        />
        <div style={{ position: "relative", maxWidth: 1240, margin: "0 auto", padding: "30px 24px 34px", display: "grid", gap: 18 }}>
          <div className="proj-filters-wrap">
            <div className="proj-bar">
              <div className="proj-card">
                <div className="mia-rail proj-seg" id="proj-filters">
                  {regions.map((c) => filterButton(c, "proj-cat"))}
                </div>
                {pages.length ? (
                  <div className="proj-progs">
                    {pages.map((c) => (
                      <Link key={c.key} href={c.href!} prefetch={false} data-filter-key={c.key} className="proj-prog">
                        <span className="proj-ico"><CategoryIcon name={c.icon} /></span>
                        {c.name}
                        <svg className="proj-out" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7" /><path d="M8 7h9v9" /></svg>
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
              {campaigns.length ? (
                <div className="proj-camps">
                  {campaigns.map((c) => (
                    <Link key={c.key} href={c.href!} prefetch={false} data-filter-key={c.key} className="proj-camp">
                      <span className="proj-ico"><CategoryIcon name={c.icon} /></span>
                      {c.name}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <section id="all" style={{ position: "relative", background: "transparent", padding: "46px 0 66px", overflow: "hidden" }}>
        <div style={{ position: "relative", maxWidth: 1240, margin: "0 auto", padding: "0 24px", display: "grid", gap: 24 }}>
          {page.items.length ? (
            <div className="proj-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 340px), 1fr))", gap: 22, justifyContent: "center" }}>
              {page.items.map((project) => (
                <ProjectDonateCard key={project.slug} project={project} />
              ))}
            </div>
          ) : loading ? null : (
            /* The approved empty state, and the right one of the three: a
               reader who filtered their way here needs the filters cleared,
               not a link somewhere else. */
            <NoResults onReset={showEverything} />
          )}

          {page.hasMore ? (
            <div ref={sentinelRef} style={{ display: "flex", justifyContent: "center", paddingTop: 26 }} aria-live="polite">
              <button
                type="button"
                onClick={loadMore}
                disabled={loading}
                className="proj-more"
                style={{ height: 50, padding: "0 30px", borderRadius: 999, border: "1px solid var(--border)", background: "#fff", color: "var(--deep)", fontFamily: "inherit", fontSize: 15, fontWeight: 900, cursor: loading ? "default" : "pointer", transition: "all .18s ease", opacity: loading ? 0.6 : 1 }}
              >
                {tCommon("loadMore", { count: PAGE_SIZE })}
              </button>
            </div>
          ) : null}
        </div>
      </section>

      <ZakatBanner />
      <TravelBanner />
      <IbadanBanner />
    </div>
  );
}
