"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { publicProjectFilters, type ProjectFilterOption } from "@/lib/minbar/project-filter-options";
import type { MinbarProject } from "@/lib/minbar/projects";
import ProjectDonateCard from "@/components/minbar/ProjectDonateCard";
import { NoResults } from "@/components/minbar/states/ContentStates";
import ZakatBanner from "@/components/minbar/banners/ZakatBanner";
import TravelBanner from "@/components/minbar/banners/TravelBanner";
import IbadanBanner from "@/components/minbar/banners/IbadanBanner";
import CategoryIcon from "./CategoryIcons";
import ProjectsHero, { type ProjectSlide } from "./ProjectsHero";
import { orderProjectsInCategory } from "@/lib/content-editor/project-order";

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
 * Filters compare category **ids**, never displayed labels: comparing labels
 * detaches the filter from its state the moment the labels are translated (the
 * same trap the handoff calls out for the FAQ and frequency chips).
 *
 * Regional chips filter the published pool. Giving programmes link to their
 * locale's dedicated page; they must not look like empty category filters, so
 * they sit on their own row with an outbound arrow. Major projects / campaigns
 * link to their own page and are set apart in gold.
 */

const PAGE_SIZE = 6;

export interface ProjectsPageProps {
  projects: MinbarProject[];
  slides: ProjectSlide[];
  filters: ProjectFilterOption[];
}

export default function ProjectsPage({ projects, slides, filters }: ProjectsPageProps) {
  const tCommon = useTranslations("common");
  const tPageTitle = useTranslations("navigation");
  const tSystem = useTranslations("system");
  const tNavigation = useTranslations("projects.catalogueNavigation");

  const [category, setCategory] = useState("all");
  const [limit, setLimit] = useState(PAGE_SIZE);

  const categories: ProjectFilterOption[] = useMemo(() => [{ key: "all", id: "all", kind: "category", slug: "all", order: -1, name: tSystem("allFilter"), icon: "layout-grid", projectIds: projects.map(project => project.id) }, ...publicProjectFilters(filters, Object.fromEntries(["gaza", "aqsa", "jerusalem", "zakat", "waqf", "restoration", "recurring"].map(key => [key, tNavigation(key)])))], [filters, projects, tSystem, tNavigation]);
  useEffect(() => {
    let hash: string; try { hash = decodeURIComponent(window.location.hash.slice(1)); } catch { return; }
    const match = filters.find(option => option.slug === hash || option.slug === `region-${hash}` || option.key === hash || option.hashes?.includes(hash));
    if (match?.href) {
      const target = new URL(match.href, window.location.origin);
      target.search = window.location.search;
      window.location.replace(target.pathname + target.search);
      return;
    }
    if (match) { setCategory(match.key); setLimit(PAGE_SIZE); }
  }, [filters]);
  const filtered = useMemo(() => {
    if (category === "all") return projects;
    const filter = filters.find(option => option.key === category);
    const ids = new Set(filter?.projectIds ?? []);
    const matching = projects.filter(project => ids.has(project.id));
    return filter?.kind === "category" ? orderProjectsInCategory(matching, filter.id) : matching;
  }, [projects, category, filters]);

  const visible = filtered.slice(0, limit);
  const remaining = Math.max(0, filtered.length - limit);
  const hasMore = remaining > 0;

  /* The next page arrives when the sentinel is a viewport away, before the
     reader reaches the end  the gap they would have scrolled into is already
     filled. The observer is rebuilt when the sentinel unmounts (nothing left)
     and remounts (a filter change resets the limit). */
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) setLimit((n) => n + PAGE_SIZE); },
      { rootMargin: "0px 0px 100% 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, category]);

  /* One bar, three roles: regions and categories filter in place
     (segmented); major projects and campaigns are links to their own page and
     stand apart in gold; the dedicated giving pages are a row of plain links. */
  const regions = categories.filter(c => !c.href);
  const campaigns = categories.filter(c => c.href && c.kind === "programme");
  const pages = categories.filter(c => c.href && c.kind !== "programme");
  const filterButton = (c: ProjectFilterOption, className: string) => (
    <button
      key={c.key}
      type="button"
      data-filter-key={c.key}
      data-cat={category === c.key ? "1" : ""}
      aria-pressed={category === c.key}
      aria-controls="all"
      onClick={() => {
        setCategory(c.key);
        setLimit(PAGE_SIZE);
      }}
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
          {visible.length ? (
            <div className="proj-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 340px), 1fr))", gap: 22, justifyContent: "center" }}>
              {visible.map((project) => (
                <ProjectDonateCard key={project.slug} project={project} />
              ))}
            </div>
          ) : (
            /* The approved empty state, and the right one of the three: a
               reader who filtered their way here needs the filters cleared,
               not a link somewhere else. */
            <NoResults onReset={() => setCategory("all")} />
          )}

          {remaining > 0 ? (
            <div ref={sentinelRef} style={{ display: "flex", justifyContent: "center", paddingTop: 26 }} aria-live="polite">
              <button
                type="button"
                onClick={() => setLimit((n) => n + PAGE_SIZE)}
                className="proj-more"
                style={{ height: 50, padding: "0 30px", borderRadius: 999, border: "1px solid var(--border)", background: "#fff", color: "var(--deep)", fontFamily: "inherit", fontSize: 15, fontWeight: 900, cursor: "pointer", transition: "all .18s ease" }}
              >
                {tCommon("loadMore", { count: remaining })}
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
