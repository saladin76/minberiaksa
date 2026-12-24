"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

const FAQS = ["q1", "q2", "q3", "q4", "q5"] as const;

/**
 * The waqf page's closing FAQ accordion  purely informational, below every
 * interactive section (the picker, the certificate, the cart), and never
 * needed for the page's first paint. Split out of WaqfPage.tsx and lazy
 * mounted (see LazyWaqfFaq) so its own JS and i18n lookups don't compete with
 * the donation flow above it (Clarity: INP sitewide, 2026-12-19 audit).
 */
export default function WaqfFaq() {
  const t = useTranslations("waqf");
  const [openFaq, setOpenFaq] = useState(-1);
  return (
    <section id="faq" style={{ background: "#fff", padding: "62px 0", borderBottom: "1px solid var(--border)" }}>
      <div style={{ maxWidth: 900, margin: "0 auto", padding: "0 24px" }}>
        <h2 style={{ margin: "0 0 18px", fontSize: "clamp(24px,2.6vw,34px)", lineHeight: 1.2, fontWeight: 900 }}>{t("waqfFaq")}</h2>
        <div style={{ display: "grid", borderTop: "1px solid var(--border)" }}>
          {FAQS.map((id, i) => {
            const open = openFaq === i;
            return (
              <div key={id} style={{ borderBottom: "1px solid var(--border)" }}>
                <button
                  type="button"
                  onClick={() => setOpenFaq(open ? -1 : i)}
                  aria-expanded={open}
                  style={{ width: "100%", display: "flex", alignItems: "center", gap: 14, padding: "18px 0", background: "transparent", border: 0, cursor: "pointer", fontFamily: "inherit", fontSize: 16, fontWeight: 800, color: "var(--deep)", textAlign: "start" }}
                >
                  {t(`faq_${id}`)}
                  <span aria-hidden="true" style={{ marginInlineStart: "auto", color: "var(--gold)", fontSize: 18 }}>
                    {open ? "−" : "+"}
                  </span>
                </button>
                <div style={{ maxHeight: open ? 500 : 0, opacity: open ? 1 : 0, padding: open ? "0 0 18px" : 0, overflow: "hidden", color: "var(--muted)", fontSize: 15, lineHeight: 1.9, transition: "all .3s cubic-bezier(.22,.61,.36,1)" }}>
                  {t(`faqA_${id}`)}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
