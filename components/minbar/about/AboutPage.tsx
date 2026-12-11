"use client";

import { useLocale, useTranslations } from "next-intl";
import { localeDirection } from "@/lib/locales";
import { miaPath } from "@/lib/minbar/routes";
import { ORG } from "@/lib/minbar/org";
import { Button } from "@/components/minbar/ds";
import ZakatBanner from "@/components/minbar/banners/ZakatBanner";
import TravelBanner from "@/components/minbar/banners/TravelBanner";
import IbadanBanner from "@/components/minbar/banners/IbadanBanner";

/**
 * About us  ported from `Minbar/من نحن.dc.html`.
 *
 * The one page on the site that states who the foundation legally is, so the
 * licence number, address and phone come from `lib/minbar/org.ts` rather than
 * being retyped: the Footer prints the same three facts, and two copies drift.
 *
 * Content order matches the handoff exactly  mission and method side by side,
 * then vision beside the five objectives, then the four departments, the four
 * areas of work, the legal status, and a closing call.
 */

/** Objective keys, in the order the handoff lists them. */
const OBJECTIVES = ["objective1", "objective2", "objective3", "objective4", "objective5"] as const;

/**
 * The four departments. Each carries only the points it actually has  the
 * finance department has one, and padding it out to match the others would be
 * inventing work the foundation does not claim.
 */
const DEPARTMENTS: ReadonlyArray<{ title: string; points: readonly string[] }> = [
  { title: "dept1Title", points: ["dept1P1", "dept1P2", "dept1P3", "dept1P4"] },
  { title: "dept2Title", points: ["dept2P1", "dept2P2", "dept2P3"] },
  { title: "dept3Title", points: ["dept3P1"] },
  { title: "dept4Title", points: ["dept4P1", "dept4P2", "dept4P3"] },
];

/** The four areas of work, as title/body key pairs. */
const PILLARS: ReadonlyArray<{ title: string; text: string }> = [
  { title: "pillar1Title", text: "pillar1Text" },
  { title: "pillar2Title", text: "pillar2Text" },
  { title: "pillar3Title", text: "pillar3Text" },
  { title: "pillar4Title", text: "pillar4Text" },
];

/**
 * "Impact in numbers" figures. The team's own figures, pending their sign-off
 * before this goes live  kept in one place, not translation strings, since
 * they don't vary by locale. Update here once the real counts are confirmed.
 */
const IMPACT_STATS: ReadonlyArray<{ value: string; labelKey: string }> = [
  { value: "+120,000", labelKey: "statFamilies" },
  { value: "+1,300", labelKey: "statProjects" },
  { value: "+3,500", labelKey: "statPreachers" },
  { value: "+30", labelKey: "statCountries" },
];

/** Beneficiary growth by year, in thousands  same placeholder figures as the handoff. */
const GROWTH_BY_YEAR: ReadonlyArray<{ year: number; thousands: number }> = [
  { year: 2019, thousands: 4 },
  { year: 2020, thousands: 7 },
  { year: 2021, thousands: 11 },
  { year: 2022, thousands: 15 },
  { year: 2023, thousands: 22 },
  { year: 2024, thousands: 31 },
  { year: 2025, thousands: 40 },
  { year: 2026, thousands: 48 },
];

/** Project distribution by area of work, as the handoff's donut chart shows it. */
const DISTRIBUTION: ReadonlyArray<{ labelKey: string; percent: number; color: string }> = [
  { labelKey: "pillar1Title", percent: 44, color: "#7C2318" },
  { labelKey: "pillar2Title", percent: 30, color: "var(--gold)" },
  { labelKey: "pillar3Title", percent: 15, color: "#1E2530" },
  { labelKey: "pillar4Title", percent: 11, color: "#A93428" },
];

const ACHIEVEMENTS: ReadonlyArray<{ title: string; areaKey: string }> = [
  { title: "achievement1Title", areaKey: "achievement1Area" },
  { title: "achievement2Title", areaKey: "achievement2Area" },
  { title: "achievement3Title", areaKey: "achievement3Area" },
];

/** A small donut built from stacked SVG arcs  no charting library, matching how
 * the rest of this codebase builds its charts (see RamadanResults.tsx). */
function DonutChart({ segments }: { segments: ReadonlyArray<{ percent: number; color: string }> }) {
  const r = 52, c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg width={136} height={136} viewBox="0 0 136 136" role="img" aria-hidden="true">
      <circle cx={68} cy={68} r={r} fill="none" stroke="var(--border)" strokeWidth={20} />
      {segments.map((s, i) => {
        const len = (s.percent / 100) * c;
        const circle = (
          <circle
            key={i}
            cx={68}
            cy={68}
            r={r}
            fill="none"
            stroke={s.color}
            strokeWidth={20}
            strokeDasharray={`${len} ${c - len}`}
            strokeDashoffset={-offset}
            transform="rotate(-90 68 68)"
          />
        );
        offset += len;
        return circle;
      })}
    </svg>
  );
}

/** A simple vertical bar chart, same approach as the admin Ramadan results page. */
function BarChart({ data, max }: { data: ReadonlyArray<{ label: string; value: number }>; max: number }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 10, height: 160 }}>
      {data.map((d) => (
        <div key={d.label} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 800, color: "var(--deep)" }}>{d.value}</span>
          <div style={{ width: "100%", maxWidth: 34, height: Math.max(4, (d.value / max) * 120), background: "var(--gold)", borderRadius: "4px 4px 0 0" }} />
          <span style={{ fontSize: 11, color: "var(--muted)" }}>{d.label}</span>
        </div>
      ))}
    </div>
  );
}

/** A small gold diamond  the handoff's list marker throughout this page. */
function Diamond({ size = 6, top = 8 }: { size?: number; top?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ flex: "0 0 auto", marginTop: top, width: size, height: size, background: "var(--gold)", transform: "rotate(45deg)" }}
    />
  );
}

const SECTION = { maxWidth: 1240, margin: "0 auto", padding: "0 24px" } as const;
const H2 = { margin: 0, fontSize: "clamp(24px,2.6vw,34px)", lineHeight: 1.3, fontWeight: 900 } as const;

export default function AboutPage() {
  const locale = useLocale();
  const dir = localeDirection(locale);
  const t = useTranslations("about");
  const tCommon = useTranslations("common");
  const tNav = useTranslations("navigation");

  /* The hero gradient deepens away from the reader, so it flips with the
     writing direction rather than always pointing left. */
  const heroGradient = `linear-gradient(to ${dir === "rtl" ? "left" : "right"}, #7C2318, #A93428)`;

  return (
    <div className="ab-page">
      <section id="hero" style={{ position: "relative", background: heroGradient, overflow: "hidden" }}>
        <div aria-hidden="true" className="ab-hero-pattern" />
        <div style={{ ...SECTION, position: "relative", padding: "70px 24px", display: "grid", gap: 16, justifyItems: "start" }}>
          <h1 className="ab-in" style={{ margin: 0, fontSize: "clamp(30px,3.6vw,50px)", lineHeight: 1.35, fontWeight: 900, color: "#fff" }}>
            {t("heroTitle")}
          </h1>
          <div className="ab-in ab-in-1" style={{ width: 90, height: 2, background: "#fff", opacity: 0.75 }} />
          <p className="ab-in ab-in-2" style={{ margin: 0, maxWidth: "62ch", fontSize: 17, lineHeight: 1.9, color: "rgba(255,255,255,.92)" }}>
            {t("heroSubtitle")}
          </p>
        </div>
      </section>

      <section style={{ background: "#fff", borderBottom: "1px solid var(--border)", padding: "64px 0" }}>
        <div className="ab-two" style={{ ...SECTION, display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 46, alignItems: "start" }}>
          <div className="ab-in" style={{ display: "grid", gap: 16 }}>
            <h2 style={H2}>{t("sectionMission")}</h2>
            <p style={{ margin: 0, fontSize: 16, lineHeight: 1.95, color: "var(--muted)" }}>{t("mission")}</p>
          </div>
          <div className="ab-in ab-in-1" style={{ display: "grid", gap: 16 }}>
            <h2 style={H2}>{t("sectionHowWeWork")}</h2>
            <p style={{ margin: 0, fontSize: 16, lineHeight: 1.95, color: "var(--muted)" }}>{t("howWeWork")}</p>
          </div>
        </div>
      </section>

      <section style={{ background: "var(--sand)", borderBottom: "1px solid var(--border)", padding: "64px 0" }}>
        <div style={SECTION}>
          <h2 style={{ ...H2, margin: "0 0 6px" }}>{t("impactTitle")}</h2>
          <p style={{ margin: "0 0 28px", fontSize: 15, color: "var(--muted)" }}>{t("impactSubtitle")}</p>
          <div className="ab-grid4" style={{ marginBottom: 32 }}>
            {IMPACT_STATS.map((s) => (
              <div key={s.labelKey} style={{ display: "grid", gap: 6, padding: 22, background: "#fff", border: "1px solid var(--border)" }}>
                <b style={{ fontSize: "clamp(24px,2.4vw,32px)", fontWeight: 900, color: "var(--deep)" }}>{s.value}</b>
                <span style={{ fontSize: 13.5, color: "var(--muted)", lineHeight: 1.7 }}>{t(s.labelKey)}</span>
              </div>
            ))}
          </div>
          <div className="ab-two" style={{ display: "grid", gridTemplateColumns: "minmax(0,.9fr) minmax(0,1.3fr)", gap: 40, alignItems: "center" }}>
            <div style={{ display: "grid", gap: 14, justifyItems: "start" }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{t("distributionChartTitle")}</h3>
              <DonutChart segments={DISTRIBUTION} />
              <div style={{ display: "grid", gap: 6 }}>
                {DISTRIBUTION.map((d) => (
                  <div key={d.labelKey} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                    <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 2, background: d.color }} />
                    <span style={{ color: "var(--muted)" }}>{t(d.labelKey)} {d.percent}%</span>
                  </div>
                ))}
              </div>
            </div>
            <div style={{ display: "grid", gap: 14 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{t("growthChartTitle")}</h3>
              <BarChart
                data={GROWTH_BY_YEAR.map((g) => ({ label: String(g.year), value: g.thousands }))}
                max={Math.max(...GROWTH_BY_YEAR.map((g) => g.thousands))}
              />
            </div>
          </div>
        </div>
      </section>

      <section style={{ background: "#fff", borderBottom: "1px solid var(--border)", padding: "64px 0" }}>
        <div className="ab-two" style={{ ...SECTION, display: "grid", gridTemplateColumns: "minmax(0,.85fr) minmax(0,1.15fr)", gap: 46, alignItems: "start" }}>
          <div style={{ display: "grid", gap: 14, alignContent: "start" }}>
            <h2 style={H2}>{t("sectionVision")}</h2>
            <p style={{ margin: 0, fontSize: 16.5, lineHeight: 1.9, color: "var(--deep)", fontWeight: 700 }}>{t("vision")}</p>
            <p style={{ margin: 0, fontSize: 15.5, lineHeight: 1.9, color: "var(--muted)" }}>{t("visionDetail")}</p>
          </div>
          <div style={{ display: "grid", gap: 12 }}>
            <h2 style={{ ...H2, margin: "0 0 4px", fontSize: "clamp(22px,2.3vw,30px)" }}>{t("sectionObjectives")}</h2>
            {OBJECTIVES.map((key) => (
              <div
                key={key}
                style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "14px 18px", background: "#fff", border: "1px solid var(--border)", borderInlineStart: "3px solid var(--gold)" }}
              >
                <Diamond />
                <span style={{ fontSize: 14.5, lineHeight: 1.85, color: "var(--deep)" }}>{t(key)}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section style={{ background: "#fff", borderBottom: "1px solid var(--border)", padding: "64px 0" }}>
        <div style={SECTION}>
          <h2 style={{ ...H2, margin: "0 0 26px" }}>{t("sectionDepartments")}</h2>
          <div className="ab-grid4">
            {DEPARTMENTS.map((dept) => (
              <div
                key={dept.title}
                className="ab-card"
                style={{ display: "grid", gap: 10, alignContent: "start", padding: 22, background: "var(--sand)", border: "1px solid var(--border)", borderTop: "3px solid var(--gold)" }}
              >
                <b style={{ fontSize: 17, lineHeight: 1.4 }}>{t(dept.title)}</b>
                <div style={{ display: "grid", gap: 6 }}>
                  {dept.points.map((point) => (
                    <div key={point} style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                      <Diamond size={5} top={7} />
                      <span style={{ color: "var(--muted)", fontSize: 14, lineHeight: 1.85 }}>{t(point)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section style={{ background: "var(--sand)", borderBottom: "1px solid var(--border)", padding: "64px 0" }}>
        <div style={SECTION}>
          <h2 style={{ ...H2, margin: "0 0 26px" }}>{t("sectionPillars")}</h2>
          <div className="ab-grid4">
            {PILLARS.map((pillar) => (
              <div
                key={pillar.title}
                className="ab-card"
                style={{ display: "grid", gap: 8, alignContent: "start", padding: 22, background: "#fff", border: "1px solid var(--border)", borderTop: "3px solid var(--gold)" }}
              >
                <b style={{ fontSize: 17, lineHeight: 1.4 }}>{t(pillar.title)}</b>
                <span style={{ color: "var(--muted)", fontSize: 14, lineHeight: 1.85 }}>{t(pillar.text)}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section style={{ background: "#fff", borderBottom: "1px solid var(--border)", padding: "64px 0" }}>
        <div style={SECTION}>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 26 }}>
            <div style={{ display: "grid", gap: 4 }}>
              <h2 style={H2}>{t("achievementsTitle")}</h2>
              <span style={{ fontSize: 14, color: "var(--muted)" }}>{t("achievementsSubtitle")}</span>
            </div>
            <a href={miaPath("reports", locale)} style={{ fontSize: 14, fontWeight: 800, color: "var(--deep)", textDecoration: "none", border: "1px solid var(--border)", padding: "9px 16px", whiteSpace: "nowrap" }}>
              {t("achievementsCta")}
            </a>
          </div>
          <div className="ab-grid4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px,1fr))" }}>
            {ACHIEVEMENTS.map((a) => (
              <div key={a.title} className="ab-card" style={{ display: "grid", border: "1px solid var(--border)", overflow: "hidden" }}>
                <div aria-hidden="true" style={{ height: 150, background: "linear-gradient(160deg, var(--sand), #E4D9C2)" }} />
                <div style={{ display: "grid", gap: 6, padding: 18 }}>
                  <span style={{ alignSelf: "start", fontSize: 11.5, fontWeight: 900, padding: "3px 10px", background: "var(--deep)", color: "#fff" }}>
                    {t(a.areaKey)}
                  </span>
                  <b style={{ fontSize: 15.5, lineHeight: 1.5 }}>{t(a.title)}</b>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section style={{ background: "#fff", borderBottom: "1px solid var(--border)", padding: "64px 0" }}>
        <div className="ab-two" style={{ ...SECTION, display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 46, alignItems: "center" }}>
          <div style={{ display: "grid", gap: 14 }}>
            <h2 style={H2}>{t("sectionLegal")}</h2>
            <p style={{ margin: 0, fontSize: 16, lineHeight: 1.95, color: "var(--muted)" }}>{t("legalText")}</p>
            <div style={{ display: "grid", gap: 6, padding: "18px 20px", background: "var(--sand)", border: "1px solid rgba(211,154,39,.5)", borderInlineStart: "3px solid var(--gold)" }}>
              <span style={{ fontSize: 12.5, fontWeight: 900, color: "var(--gold)", letterSpacing: ".05em" }}>{t("licenseNumberLabel")}</span>
              {/* A licence number is Latin digits and a slash: isolated so an
                  RTL paragraph cannot reorder it into a different number. */}
              <span dir="ltr" style={{ unicodeBidi: "isolate", display: "inline-block", fontSize: 16, fontWeight: 900 }}>
                {ORG.licenseNumber}
              </span>
              <span style={{ fontSize: 14, color: "var(--muted)" }}>{t("licenseDate")}</span>
            </div>
          </div>
          <div style={{ display: "grid", gap: 12, padding: "22px 24px", background: "var(--sand)", borderInlineStart: "3px solid var(--gold)" }}>
            <span style={{ fontSize: 13, fontWeight: 900, color: "var(--gold)", letterSpacing: ".04em" }}>{t("addressLabel")}</span>
            <span style={{ fontSize: 15, lineHeight: 1.8 }}>{ORG.address}</span>
            <span style={{ fontSize: 13, fontWeight: 900, color: "var(--gold)", letterSpacing: ".04em", marginTop: 8 }}>{t("contactLabel")}</span>
            <span style={{ fontSize: 15, lineHeight: 1.8 }}>
              {ORG.email}
              <br />
              <span dir="ltr" style={{ unicodeBidi: "isolate", display: "inline-block" }}>{ORG.phone}</span>
            </span>
          </div>
        </div>
      </section>

      <section style={{ position: "relative", background: "var(--deep)", padding: "56px 0", overflow: "hidden" }}>
        <div aria-hidden="true" className="ab-cta-pattern" />
        <div style={{ ...SECTION, position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 24, flexWrap: "wrap" }}>
          <h2 className="ab-in" style={{ margin: 0, fontSize: "clamp(24px,2.6vw,32px)", fontWeight: 900, color: "#fff" }}>
            {t("ctaTagline")}
          </h2>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <Button variant="primary" href={miaPath("projects", locale)} style={{ whiteSpace: "nowrap" }}>
              {tCommon("donate")}
            </Button>
            <Button variant="outline" href={miaPath("contact", locale)} style={{ whiteSpace: "nowrap" }}>
              {tNav("contact")}
            </Button>
          </div>
        </div>
      </section>

      <ZakatBanner />
      <TravelBanner />
      <IbadanBanner />
    </div>
  );
}
