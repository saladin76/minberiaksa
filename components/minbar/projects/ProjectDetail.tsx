"use client";

import { PublicRichText } from "@/components/content/PublicRichText";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { miaPath } from "@/lib/minbar/routes";
import type { MinbarProject, MinbarProjectComment, MinbarProjectUpdate } from "@/lib/minbar/projects";
import ZakatBanner from "@/components/minbar/banners/ZakatBanner";
import TravelBanner from "@/components/minbar/banners/TravelBanner";
import IbadanBanner from "@/components/minbar/banners/IbadanBanner";
import { ArrowGlyph } from "@/components/minbar/home/TopSections";
import DonationPanel from "./DonationPanel";
import ProjectHeroMedia from "./ProjectHeroMedia";
import ProjectImage from "./ProjectImage";
import ProjectVideo from "./ProjectVideo";
import ProjectComments from "./ProjectComments";
import ProjectUpdatePost from "./ProjectUpdatePost";
import ConciergeEntry from "@/components/minbar/concierge/ConciergeEntry";

/**
 * Project detail  ported from `Minbar/تفاصيل مشروع.dc.html`.
 *
 * Breadcrumb, hero, the sticky donation panel, a tabbed body (about / field
 * updates / gallery), a project FAQ with zakat and waqf cross-links, and
 * related projects.
 *
 * Every campaign field the page can show is shown: the whole formatted
 * description, the campaign's own video and photos, each category it is filed
 * under, how many donors it has, and donors' messages.
 *
 * The Updates and Gallery tabs only appear when there is something in them.
 * The handoff is firm that reports and photographs are shown once approved and
 * linked to the project  an empty tab implies content that does not exist.
 */

export interface ProjectDetailProps {
  preview?: boolean;
  project: MinbarProject;
  updates: MinbarProjectUpdate[];
  gallery: string[];
  related: MinbarProject[];
  /** Settled donations to this campaign. */
  donorCount: number;
  comments: MinbarProjectComment[];
}

export default function ProjectDetail({ project, updates, gallery, related, donorCount, comments, preview = false }: ProjectDetailProps) {
  const locale = useLocale();
  const t = useTranslations("projects");
  const tCommon = useTranslations("common");
  const tNav = useTranslations("navigation");
  const tHome = useTranslations("homepage");
  const tExtras = useTranslations("ProjectExtras");
  /* The description lives in the About tab only (owner, 2026-12-09): the hero used to repeat its
     opening under the photo, so donors read the same text twice. */

  const tabs = [
    { id: "about", label: t("tabAbout"), available: true },
    { id: "updates", label: t("tabUpdates"), available: updates.length > 0 },
    { id: "gallery", label: t("tabField"), available: gallery.length > 0 },
    /* Always offered: an empty list still invites the first message. */
    { id: "comments", label: comments.length ? `${tExtras("tabComments")} (${comments.length})` : tExtras("tabComments"), available: true },
  ].filter((tab) => tab.available);

  const [tab, setTab] = useState("about");

  /* A link to #updates (the update emails use one) or #comments opens that
     tab and brings the section into view. */
  useEffect(() => {
    const wanted = window.location.hash.replace("#", "");
    if (!wanted || !tabs.some((item) => item.id === wanted)) return;
    setTab(wanted);
    window.requestAnimationFrame(() => document.getElementById("pd-article-body")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div style={{ position: "relative" }}>
      <div
        aria-hidden="true"
        data-aqsa-pattern=""
        style={{
          position: "fixed",
          inset: 0,
          backgroundImage: "url('/minbar/assets/patterns/aqsa-white-pattern.webp')",
          backgroundRepeat: "repeat",
          backgroundSize: "620px 620px",
          opacity: 0.075,
          pointerEvents: "none",
          zIndex: 0,
        }}
      />
      <img
        src="/minbar/assets/aqsa-dome-line.png"
        alt=""
        aria-hidden="true"
        style={{ position: "fixed", left: "50%", top: "76%", transform: "translate(-50%,-50%)", width: "58vw", maxWidth: 860, height: "auto", opacity: 0.1, pointerEvents: "none", zIndex: 0 }}
      />

      {/* Breadcrumb  `PRODUCTION_SEO_CONTRACT.md` asks for BreadcrumbList
          structured data on detail pages; it is emitted by the route. */}
      <nav aria-label={tNav("home")} style={{ position: "relative", zIndex: 1, background: "rgba(255,255,255,.86)", borderBottom: "1px solid var(--border)" }}>
        <div style={{ maxWidth: 1240, margin: "0 auto", padding: "11px 24px", display: "flex", alignItems: "center", gap: 9, fontSize: 12.5, fontWeight: 700, color: "var(--muted)", flexWrap: "wrap" }}>
          <Link href={miaPath("home", locale)}>{tNav("home")}</Link>
          <span aria-hidden="true" style={{ color: "var(--gold)" }}>
            <ArrowGlyph size={11} />
          </span>
          <Link href={miaPath("projects", locale)}>{tNav("projects")}</Link>
          <span aria-hidden="true" style={{ color: "var(--gold)" }}>
            <ArrowGlyph size={11} />
          </span>
          <span style={{ color: "var(--deep)" }}>{project.title}</span>
        </div>
      </nav>

      {/* No `overflow: hidden` on this section: it would make the section the
          donation panel's sticky container, so the panel's `top: 122px` would
          count from the section's edge and push it ~90px below the image
          beside it (and it would never stick). Only the ornament is clipped.

          `#pd-top` used to be just the hero+title row, with the tabs/body and
          the FAQ/zakat/waqf cards in a SECOND, separate two-column grid below
          it (`#pd-body`). A CSS grid row is as tall as its tallest column, so
          whenever the article side (hero+title, no video, no long updates)
          was shorter than the donation panel beside it, the row still had to
          match the panel's height  leaving a large blank gap under the title
          before the next section began (owner, 2026-12-12: "في مسافة كبيرة").
          The fix is structural, not a padding tweak: the whole article (hero,
          title, tabs, description) and the whole sidebar (donation panel,
          concierge prompt, FAQ, zakat/waqf cross-links) are now the grid's
          only two items, in ONE row  so the row's height follows whichever
          side actually has more content, which in practice is almost always
          the article. */}
      <section style={{ position: "relative", zIndex: 1, padding: "34px 0 56px" }}>
        <span aria-hidden="true" style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none" }}>
          <svg viewBox="0 0 220 220" style={{ position: "absolute", insetInlineEnd: -40, top: -30, width: 220, height: 220, opacity: 0.06 }}>
            <path d="M110 220V140a70 70 0 0 1 70-70h40" fill="none" stroke="var(--gold)" strokeWidth="2" />
            <circle cx="180" cy="70" r="5" fill="var(--gold)" />
          </svg>
        </span>

        <div id="pd-top" style={{ maxWidth: 1240, margin: "0 auto", padding: "0 24px", display: "grid", gridTemplateColumns: "minmax(0,1.32fr) minmax(330px,.68fr)", gap: 34, alignItems: "start" }}>
          <div className="pd-project-main" style={{ display: "grid", gap: 18, minWidth: 0 }}>
            <ProjectHeroMedia images={project.images.length ? project.images : project.image ? [project.image] : []} coverFallbacks={project.coverFallbacks} title={project.title} imageAlt={project.imageAlt}>
              {project.regionLabel ? (
                <span style={{ position: "absolute", insetInlineStart: 16, top: 16, display: "inline-flex", alignItems: "center", gap: 7, padding: "6px 13px", borderRadius: 999, background: "rgba(16,33,43,.78)", color: "#fff", fontSize: 12, fontWeight: 900 }}>
                  <span aria-hidden="true" style={{ width: 5, height: 5, background: "var(--gold)", transform: "rotate(45deg)" }} />
                  {project.regionLabel}
                </span>
              ) : null}
            </ProjectHeroMedia>

            <div className="pd-project-summary" style={{ display: "grid", gap: 12 }}>
              <h1 style={{ margin: 0, fontSize: "clamp(27px,3vw,40px)", lineHeight: 1.32, fontWeight: 900, letterSpacing: "-.01em" }}>{project.title}</h1>
              {project.categories.length ? (
                <nav aria-label={tExtras("categories")} style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                  {project.categories.map((category) => (
                    <Link
                      key={category.id}
                      /* By id: the category route resolves it to the canonical, localised page. */
                      href={`/${locale}/category/${category.id}`}
                      style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 12px", borderRadius: 999, border: "1px solid rgba(211,154,39,.5)", background: "var(--sand)", color: "#8a5d16", fontSize: 12.5, fontWeight: 900 }}
                    >
                      <span aria-hidden="true" style={{ width: 5, height: 5, background: "var(--gold)", transform: "rotate(45deg)" }} />
                      {category.label}
                    </Link>
                  ))}
                </nav>
              ) : null}
            </div>

            {project.videoUrl ? (
              <div className="pd-project-video" style={{ display: "grid", gap: 10 }}>
                <b style={{ fontSize: 15.5 }}>{tExtras("video")}</b>
                <ProjectVideo url={project.videoUrl} title={project.title} />
              </div>
            ) : null}

            <div id="pd-article-body" className="pd-article-body" style={{ display: "grid", gap: 22, minWidth: 0, marginTop: 30 }}>
              <div className="pd-tabs" style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--border)", flexWrap: "wrap" }}>
                {tabs.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-tab={tab === item.id ? "1" : ""}
                    onClick={() => setTab(item.id)}
                    className="pd-tab"
                    style={{ height: 46, padding: "0 17px", border: 0, borderBottom: "3px solid transparent", background: "transparent", color: "var(--muted)", fontFamily: "inherit", fontSize: 15, fontWeight: 900, cursor: "pointer", transition: "all .18s ease" }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {tab === "about" ? (
                <div style={{ display: "grid", gap: 20 }}>
                  {/* The description as written in the dashboard's editor
                      headings, paragraphs and list items. */}
                  {project.richBody?.length ? <PublicRichText nodes={project.richBody} /> : project.body.map((block, index) =>
                    block.kind === "h2" ? (
                      <h2 key={index} style={{ margin: "6px 0 0", fontSize: 20, lineHeight: 1.5, fontWeight: 900 }}>{block.text}</h2>
                    ) : block.kind === "li" ? (
                      <p key={index} style={{ margin: 0, display: "flex", gap: 10, fontSize: 16.5, lineHeight: 2, fontWeight: 500, color: "var(--muted)" }}>
                        <span aria-hidden="true" style={{ flex: "0 0 auto", width: 6, height: 6, marginTop: 14, background: "var(--gold)", transform: "rotate(45deg)" }} />
                        <span>{block.text}</span>
                      </p>
                    ) : (
                      <p key={index} style={{ margin: 0, fontSize: 16.5, lineHeight: 2, fontWeight: 500, color: "var(--muted)" }}>{block.text}</p>
                    )
                  )}
                  {/* Two standing paragraphs the handoff shows on every project:
                      how the work is executed, and how it is verified. */}
                  <p style={{ margin: 0, fontSize: 16.5, lineHeight: 2, fontWeight: 500, color: "var(--muted)" }}>{t("execParagraph", { region: project.regionLabel ?? tCommon("regionGeneral") })}</p>
                  <p style={{ margin: 0, fontSize: 16.5, lineHeight: 2, fontWeight: 500, color: "var(--muted)" }}>{t("verifyParagraph")}</p>
                </div>
              ) : null}

              {tab === "updates" ? (
                /* Updates read as a feed of posts from the field  newest first. */
                <div style={{ display: "grid", gap: 16 }}>
                  {updates.map((update) => (
                    <ProjectUpdatePost key={update.id} update={update} projectTitle={project.title} />
                  ))}
                </div>
              ) : null}

              {tab === "comments" ? <div inert={preview || undefined}><ProjectComments projectId={project.id} initial={comments} /></div> : null}

              {tab === "gallery" ? (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px,1fr))", gap: 12 }}>
                  {gallery.map((src, i) => (
                    <ProjectImage
                      key={src}
                      sources={[src]}
                      alt={`${project.title}  ${i + 1}`}
                      width={320}
                      style={{ display: "block", width: "100%", aspectRatio: "4/3", objectFit: "cover", borderRadius: 10, border: "1px solid var(--border)" }}
                    />
                  ))}
                </div>
              ) : null}
            </div>

            {/* Concierge prompt, FAQ and the zakat/waqf cards live in the ARTICLE
                column, not beside the sticky donation panel. A `position: sticky`
                element stays pinned at `top` for as long as its own containing
                block is on screen; anything placed AFTER it in that same block
                keeps scrolling normally and ends up sliding in underneath the
                pinned panel, hidden behind it (caught by an automated reviewer
                on this PR, 2026-12-12). Keeping the aside column to just the
                donation panel avoids that; these cards read naturally as part
                of the article anyway. */}
            <div className="pd-project-concierge" hidden={preview}>
              {!preview ? <ConciergeEntry intent="current_page" /> : null}
            </div>

            <div className="pd-project-faq" style={{ display: "grid", gap: 12, padding: 22, background: "#fff", border: "1px solid var(--border)", borderRadius: 12 }}>
              <b style={{ fontSize: 15.5 }}>{t("projectFaq")}</b>
              {[
                // Eligibility must come from reviewed project content. The
                // generic page cannot assert that every project accepts Zakat.
                { q: t("faqTrackQ"), a: t("faqTrackA") },
                { q: t("faqRecurringQ"), a: t("faqRecurringA") },
              ].map((faq) => (
                <span key={faq.q} style={{ display: "grid", gap: 5, paddingBottom: 12, borderBottom: "1px solid var(--border)" }}>
                  <b style={{ fontSize: 14, lineHeight: 1.6 }}>{faq.q}</b>
                  <span style={{ fontSize: 13.5, lineHeight: 1.85, fontWeight: 500, color: "var(--muted)" }}>{faq.a}</span>
                </span>
              ))}
            </div>

            <Link href={miaPath("zakat", locale)} className="pd-cross pd-cross--zakat" style={{ display: "grid", gap: 7, padding: "20px 22px", borderRadius: 12, background: "linear-gradient(to left, #14603C, #1F7A4D)", color: "#fff" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 11.5, fontWeight: 900, letterSpacing: ".06em", color: "#C9EAD6" }}>
                <span aria-hidden="true" style={{ width: 5, height: 5, background: "var(--gold)", transform: "rotate(45deg)" }} />
                {tNav("zakat")}
              </span>
              <b style={{ color: "#fff", fontSize: 17, lineHeight: 1.5 }}>{tHome("zakatBannerTitle")}</b>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 800, color: "#F2D9A4" }}>
                {tCommon("zakatToPalestine")}
                <ArrowGlyph />
              </span>
            </Link>

            <Link href={miaPath("waqf", locale)} className="pd-cross" style={{ display: "grid", gap: 7, padding: "20px 22px", borderRadius: 12, background: "var(--sand)", border: "1px solid rgba(211,154,39,.5)" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 11.5, fontWeight: 900, letterSpacing: ".06em", color: "#8a5d16" }}>
                <span aria-hidden="true" style={{ width: 5, height: 5, background: "var(--gold)", transform: "rotate(45deg)" }} />
                {tNav("waqf")}
              </span>
              <b style={{ fontSize: 17, lineHeight: 1.5 }}>{tHome("waqfTitle")}</b>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 800, color: "var(--red)" }}>
                {tCommon("contributeWaqf")}
                <ArrowGlyph />
              </span>
            </Link>
          </div>

          <DonationPanel preview={preview} project={project} donorCount={donorCount} />
        </div>
      </section>

      {related.length ? (
        <section style={{ position: "relative", zIndex: 1, padding: "42px 0 56px" }}>
          <div style={{ maxWidth: 1240, margin: "0 auto", padding: "0 24px", display: "grid", gap: 20 }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 18, flexWrap: "wrap" }}>
              <h2 style={{ margin: 0, fontSize: "clamp(22px,2.3vw,30px)", fontWeight: 900 }}>{t("relatedProjects")}</h2>
              <Link href={miaPath("projects", locale)} style={{ fontSize: 14, fontWeight: 800, color: "var(--red)", display: "inline-flex", alignItems: "center", gap: 6 }}>
                {t("allProjects")}
                <ArrowGlyph />
              </Link>
            </div>
            <div id="pd-related" style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 18 }}>
              {related.map((item) => (
                <Link
                  key={item.slug}
                  href={miaPath("projectDetail", locale, item.slug)}
                  className="mia-lift"
                  style={{ position: "relative", display: "flex", flexDirection: "column", minHeight: 260, borderRadius: 14, overflow: "hidden", background: "var(--deep)", border: "1px solid var(--border)" }}
                >
                  <ProjectImage
                    sources={[item.image, ...(item.coverFallbacks ?? [])]}
                    alt={item.title}
                    width={360}
                    style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
                  />
                  <span aria-hidden="true" style={{ position: "absolute", inset: 0, background: "linear-gradient(0deg, rgba(16,33,43,.95) 28%, rgba(16,33,43,.2) 74%)" }} />
                  <span style={{ position: "relative", marginTop: "auto", display: "grid", gap: 7, padding: 18 }}>
                    {item.regionLabel ? <span style={{ fontSize: 11.5, fontWeight: 900, color: "#F2D9A4" }}>{item.regionLabel}</span> : null}
                    <b style={{ color: "#fff", fontSize: 17, lineHeight: 1.45 }}>{item.title}</b>
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <ZakatBanner />
      <TravelBanner />
      <IbadanBanner />
    </div>
  );
}
