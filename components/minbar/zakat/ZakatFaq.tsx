"use client";

import { useState, type CSSProperties } from "react";
import { useTranslations } from "next-intl";

const FAQS = ["hawl", "metal", "salary", "jewelry", "early", "channels"] as const;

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
 * The zakat page's closing FAQ accordion  purely informational and below the
 * calculator/donation flow. Split out of ZakatPage.tsx and lazy mounted (see
 * LazyZakatFaq) so its own JS and i18n lookups don't compete with the page's
 * first paint (Clarity: INP sitewide, 2026-12-19 audit).
 */
export default function ZakatFaq() {
  const t = useTranslations("zakat");
  const [openFaq, setOpenFaq] = useState(-1);
  return (
    <section id="faq" style={{ position: "relative", background: "var(--sand)", padding: "62px 0", borderBottom: "1px solid var(--border)", overflow: "hidden" }}>
      <div aria-hidden="true" data-aqsa-pattern="" style={pattern(520)} />
      <div style={{ position: "relative", maxWidth: 1240, margin: "0 auto", padding: "0 24px" }}>
        <h2 style={{ margin: "0 0 18px", fontSize: "clamp(24px,2.6vw,34px)", lineHeight: 1.2, fontWeight: 900 }}>{t("faqTitle")}</h2>
        <div style={{ display: "grid", borderTop: "1px solid var(--border)", background: "#fff", maxWidth: 900 }}>
          {FAQS.map((id, i) => {
            const open = openFaq === i;
            return (
              <div key={id} style={{ borderBottom: "1px solid var(--border)" }}>
                <button
                  type="button"
                  onClick={() => setOpenFaq(open ? -1 : i)}
                  aria-expanded={open}
                  style={{ width: "100%", display: "flex", alignItems: "center", gap: 14, padding: 18, background: "transparent", border: 0, cursor: "pointer", fontFamily: "inherit", fontSize: 16, fontWeight: 800, color: "var(--deep)", textAlign: "start" }}
                >
                  {t(`faq_${id}_q`)}
                  <span aria-hidden="true" style={{ marginInlineStart: "auto", color: "var(--gold)", fontSize: 18 }}>
                    {open ? "−" : "+"}
                  </span>
                </button>
                <div style={{ maxHeight: open ? 500 : 0, opacity: open ? 1 : 0, padding: open ? "0 18px 18px" : "0 18px", overflow: "hidden", color: "var(--muted)", fontSize: 15, lineHeight: 1.85, transition: "all .3s cubic-bezier(.22,.61,.36,1)" }}>
                  {t(`faq_${id}_a`)}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
