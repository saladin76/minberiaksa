"use client";

import type { CSSProperties } from "react";
import { useTranslations } from "next-intl";

const BENEFITS = [
  { id: "sustain", image: "/minbar/assets/icon-recurring-sustain.png" },
  { id: "duty", image: "/minbar/assets/icon-recurring-duty.png" },
  { id: "fund", image: "/minbar/assets/icon-recurring-fund.png" },
  { id: "habit", image: "/minbar/assets/icon-recurring-habit.png" },
] as const;

/**
 * Funds a recurring plan can serve. `ibadan` and `travel` take their titles
 * from `navigation`, where those two projects are already named.
 */
const SERVED: ReadonlyArray<{ id: string; titleNs: "recurring" | "navigation"; titleKey: string }> = [
  { id: "aqsa", titleNs: "recurring", titleKey: "fund_aqsa" },
  { id: "relief", titleNs: "recurring", titleKey: "fund_relief" },
  { id: "homes", titleNs: "recurring", titleKey: "fund_homes" },
  { id: "chairs", titleNs: "recurring", titleKey: "fund_chairs" },
  { id: "quran", titleNs: "recurring", titleKey: "fund_quran" },
  { id: "families", titleNs: "recurring", titleKey: "fund_families" },
  { id: "ibadan", titleNs: "navigation", titleKey: "ibadanProject" },
  { id: "travel", titleNs: "navigation", titleKey: "travelProject" },
];

const pattern = (size: number): CSSProperties => ({
  position: "absolute",
  inset: 0,
  backgroundImage: "url('/minbar/assets/patterns/aqsa-white-pattern.webp')",
  backgroundRepeat: "repeat",
  backgroundSize: `${size}px ${size}px`,
  opacity: 0.05,
  pointerEvents: "none",
});

/**
 * The three purely-informational sections below the plan picker ("what
 * recurring giving is", "why give regularly", "funds a plan serves")  static
 * text and icons, no state, nothing the picker above depends on. Split out of
 * RecurringPage.tsx and lazy mounted (see LazyRecurringInfo) so their JS and
 * i18n lookups don't compete with the picker's first paint (Clarity: INP
 * sitewide, 2026-12-19 audit).
 */
export default function RecurringInfo() {
  const t = useTranslations("recurring");
  const tNav = useTranslations("navigation");
  return (
    <>
      {/* ── What recurring giving is ─────────────────────────────────────── */}
      <section id="what" style={{ background: "#fff", padding: "52px 0", borderBottom: "1px solid var(--border)" }}>
        <div style={{ maxWidth: 1240, margin: "0 auto", padding: "0 24px", display: "grid", gap: 26 }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 24, flexWrap: "wrap" }}>
            <span style={{ flex: "0 0 auto", display: "grid", placeItems: "center", width: 60, height: 60, borderRadius: 16, background: "var(--sand)", color: "var(--gold)", boxShadow: "0 1px 2px rgba(16,33,43,.05)" }}>
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 21s-7.5-4.7-7.5-10A4.5 4.5 0 0 1 12 8a4.5 4.5 0 0 1 7.5 3c0 5.3-7.5 10-7.5 10Z" />
              </svg>
            </span>
            <div style={{ flex: "1 1 460px", minWidth: 0, display: "grid", gap: 12 }}>
              <b style={{ fontSize: 20, color: "var(--deep)" }}>{t("whatIsIt")}</b>
              <span style={{ color: "var(--muted)", fontSize: 15, lineHeight: 2 }}>{t("whatIsText")}</span>
            </div>
          </div>
        </div>
      </section>

      {/* ── Why give regularly ───────────────────────────────────────────── */}
      <section id="benefits" style={{ position: "relative", background: "var(--sand)", padding: "62px 0", overflow: "hidden" }}>
        <div aria-hidden="true" data-aqsa-pattern="" style={pattern(520)} />
        <div style={{ position: "relative", maxWidth: 1240, margin: "0 auto", padding: "0 24px" }}>
          <h2 style={{ margin: "0 0 26px", fontSize: "clamp(26px,2.8vw,38px)", lineHeight: 1.55, fontWeight: 900, color: "var(--deep)" }}>{t("whyIt")}</h2>
          <div id="rc-benefits" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 18 }}>
            {BENEFITS.map((benefit) => (
              <div key={benefit.id} className="mia-lift" style={{ display: "flex", alignItems: "flex-start", gap: 18, padding: 28, background: "#fff", border: "1px solid var(--border)", borderRadius: 14, boxShadow: "0 1px 3px rgba(16,33,43,.05)" }}>
                <span style={{ flex: "0 0 auto", width: 60, height: 60, display: "grid", placeItems: "center", borderRadius: 16, background: "var(--sand)" }}>
                  <span
                    aria-hidden="true"
                    style={{ width: 36, height: 36, display: "block", backgroundImage: `url(${benefit.image})`, backgroundSize: "contain", backgroundRepeat: "no-repeat", backgroundPosition: "center" }}
                  />
                </span>
                <div style={{ display: "grid", gap: 7, minWidth: 0 }}>
                  <b style={{ fontSize: 17, lineHeight: 1.45, color: "var(--deep)" }}>{t(`benefit_${benefit.id}`)}</b>
                  <span style={{ color: "var(--muted)", fontSize: 13.5, lineHeight: 1.85 }}>{t(`benefitDesc_${benefit.id}`)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Funds a plan serves ──────────────────────────────────────────── */}
      <section id="projects" style={{ background: "#fff", padding: "62px 0", borderBlock: "1px solid var(--border)" }}>
        <div style={{ maxWidth: 1240, margin: "0 auto", padding: "0 24px" }}>
          <h2 style={{ margin: "0 0 8px", fontSize: "clamp(26px,2.8vw,38px)", lineHeight: 1.55, fontWeight: 900, color: "var(--deep)" }}>{t("fundsServed")}</h2>
          <p style={{ margin: "0 0 26px", maxWidth: "72ch", color: "var(--muted)", fontSize: 16, lineHeight: 1.9 }}>{t("fundsLead")}</p>
          <div id="rc-funds" style={{ display: "grid", gridTemplateColumns: "repeat(4,minmax(0,1fr))", gap: 16 }}>
            {SERVED.map((fund) => (
              <div key={fund.id} className="mia-lift" style={{ display: "grid", gap: 10, alignContent: "start", padding: 24, background: "var(--sand)", border: "1px solid var(--border)", borderRadius: 14, textAlign: "center", justifyItems: "center" }}>
                <span style={{ display: "grid", placeItems: "center", width: 68, height: 68, borderRadius: "50%", background: "#fff", color: "var(--gold)" }}>
                  <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 21s-7.5-4.7-7.5-10A4.5 4.5 0 0 1 12 8a4.5 4.5 0 0 1 7.5 3c0 5.3-7.5 10-7.5 10Z" />
                  </svg>
                </span>
                <b style={{ fontSize: 16, lineHeight: 1.4, color: "var(--deep)" }}>
                  {fund.titleNs === "navigation" ? tNav(fund.titleKey) : t(fund.titleKey)}
                </b>
                <span style={{ color: "var(--muted)", fontSize: 13.5, lineHeight: 1.8 }}>{t(`fundDesc_${fund.id}`)}</span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
