"use client";

import { useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { miaPath } from "@/lib/minbar/routes";
import { Button, StatMetric } from "@/components/minbar/ds";
import { useMinbarMoney } from "@/hooks/useMinbarMoney";
import { ramadanDayToday } from "@/lib/minbar/ramadan-landing-day";

/**
 * The new public "رمضان" landing page (2026-12 PDF handoff: hero/lanterns,
 * quick-donate, the 30 doors, project cards, the last-ten-nights Qadr block,
 * the two Zakat calculators, and last Ramadan's giving).
 *
 * UI-only, by the owner's own instruction (2026-12-11, answering the question
 * of how the donate buttons should wire up): "ابني الواجهة بس الأول، من غير
 * دفع فعلي (أأمن)"  build the interface first, with no real payment. Every
 * "تبرّع" action here (the quick-donate widget, a door, a project card, the
 * Qadr auto-donate toggle, both Zakat calculators) only shows a local
 * confirmation note; none of it calls a payment API. `showNote` is the single
 * seam a future PR wires to the real checkout.
 *
 * Night 27 keeps the PDF's own definitive "ليلة القدر" label, not a softened
 * "الأرجح"  the owner's explicit instruction (2026-12-11): "سيبها زي التصميم
 * الأصلي".
 *
 * Zakat al-Fitr project (2026-12-11): the owner asked for a dedicated,
 * unpublished "زكاة فطرك لفلسطين" project (fixed $10/سهم, one سهم per person)
 * created in the dashboard so this section can eventually point at it. Its id
 * is kept here so wiring the real checkout later is a one-line change instead
 * of a new feature; until the owner flips it to active/published, any public
 * link to it 404s, so the CTA below still only shows a local note like every
 * other "تبرّع" action on this page.
 */
const ZAKAT_FITR_PROJECT_ID = "6b1c5357f136ed906a028dcd"; // "زكاة فطرك لفلسطين" — dashboard draft, not yet published

const NAVY = "#1E2530", RED = "#7A2419", BRICK = "#AB422F", GOLD = "#CD8B2B", CREAM = "#FBF6EE", MUTED = "#5B6574", LINE = "#E8DFCF";

export type RamadanLandingProject = { id: string; title: string; note: string; region: "quds" | "gaza" | "both" };
export type RamadanLandingDoorView = { day: number; project: RamadanLandingProject | null };

export interface RamadanLandingPageProps {
  locale: string;
  hijriYear: number;
  startDate: string; // YYYY-MM-DD, 1 Ramadan
  quickAmounts: number[];
  zakatFitrPerPerson: number;
  doors: RamadanLandingDoorView[];
  projects: RamadanLandingProject[];
  lastYear: { meals: number; baskets: number; zakatFamilies: number; fitrBeneficiaries: number; verified: boolean };
  whatsappNumber: string;
}

// The hero and Qadr sections pair a fluid column with a fixed-width card
// (360px / 420px). That second column alone exceeds a phone's viewport, so
// below it both grids drop to a single column -- the fixed-width card simply
// becomes full-width instead of being squeezed against the text beside it.
const RESPONSIVE_STYLE = `
@media (max-width: 760px) {
  .rl-hero-grid, .rl-qadr-grid, .rl-calc-grid, .rl-doors-grid { grid-template-columns: minmax(0,1fr) !important; }
  .rl-doors-grid > div:first-child { position: static !important; }
}`;

const Moon = () => (
  <svg width="120" height="120" viewBox="0 0 120 120" fill="none" aria-hidden="true">
    <path d="M78 24a42 42 0 1 0 14 64A34 34 0 1 1 78 24z" fill={GOLD} />
  </svg>
);
const Lantern = ({ height = 60 }: { height?: number }) => (
  <svg width={height * 0.6} height={height} viewBox="0 0 36 60" fill="none" aria-hidden="true">
    <path d="M18 2v8" stroke={GOLD} strokeWidth="2" />
    <rect x="10" y="10" width="16" height="6" rx="2" fill={GOLD} />
    <path d="M8 16h20l-3 28H11z" fill={GOLD} opacity="0.92" />
    <rect x="13" y="46" width="10" height="6" rx="1" fill={GOLD} />
    <path d="M15 50l3 6 3-6" stroke={GOLD} strokeWidth="2" />
  </svg>
);

// One glance should say what a project card is *for*  a dome for Al-Quds work,
// a food parcel for Gaza relief, both together for a project that serves
// either. Replaces the identical, unlabeled cream "blob" every card used to
// share, which gave no visual cue about the project itself (2026-12-11 redesign).
const ProjectRegionIcon = ({ region }: { region: "quds" | "gaza" | "both" }) => {
  const Dome = (
    <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path d="M24 4l2.6 5.2L32 11l-5.4 1.8L24 18l-2.6-5.2L16 11l5.4-1.8z" fill={GOLD} />
      <path d="M12 44V30a12 12 0 0 1 24 0v14z" fill={NAVY} opacity="0.55" />
      <rect x="9" y="42" width="30" height="4" rx="1.5" fill={NAVY} opacity="0.5" />
    </svg>
  );
  const Parcel = (
    <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path d="M8 18l16-8 16 8-16 8z" fill={NAVY} opacity="0.4" />
      <path d="M8 18v16l16 8V26z" fill={NAVY} opacity="0.3" />
      <path d="M40 18v16l-16 8V26z" fill={NAVY} opacity="0.5" />
      <path d="M24 10v34" stroke={GOLD} strokeWidth="2" opacity="0.8" />
    </svg>
  );
  if (region === "both") {
    return (
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ transform: "scale(0.82)" }}>{Dome}</span>
        <span style={{ transform: "scale(0.82)" }}>{Parcel}</span>
      </span>
    );
  }
  return region === "gaza" ? Parcel : Dome;
};

// A card the PDF handoff draws for every project: a pale dome-shaped image
// panel (the real project photo once one is wired in) with the region pill
// pinned over its top-start corner, title and note below, and the donate
// button at the content column's own start edge  not centred full-width like
// the first pass. Shared by the door-detail reveal and the projects grid so
// both read as the same visual language (2026-12-12 redesign, per the handoff
// PDF and the owner's "شكل الكروت/الشبكة يتغير").
function ProjectCard({ project, t, tc, onDonate, compact }: { project: RamadanLandingProject; t: (key: string) => string; tc: (key: string) => string; onDonate: () => void; compact?: boolean }) {
  const regionLabel = project.region === "both" ? t("regionBoth") : project.region === "gaza" ? t("regionGaza") : t("regionQuds");
  const regionColor = project.region === "gaza" ? "#1F7A4D" : RED;
  return (
    <article style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 18, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      <div style={{ position: "relative", height: compact ? 96 : 118 }}>
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: CREAM, borderRadius: "0 0 50% 50% / 0 0 38% 38%", display: "grid", placeItems: "center" }}>
          <ProjectRegionIcon region={project.region} />
        </div>
        <span style={{ position: "absolute", insetInlineStart: 12, top: 12, padding: "3px 11px", borderRadius: 999, fontSize: 11.5, fontWeight: 800, background: regionColor, color: "#fff" }}>
          {regionLabel}
        </span>
      </div>
      <div style={{ padding: compact ? 16 : 18, display: "grid", gap: 10, flex: "1 1 auto" }}>
        <b style={{ fontSize: compact ? 15.5 : 17, lineHeight: 1.4 }}>{project.title}</b>
        <p style={{ margin: 0, color: MUTED, fontSize: 14, lineHeight: 1.75, flex: "1 1 auto" }}>{project.note}</p>
        <Button variant="primary" onClick={onDonate} style={{ justifySelf: "start" }}>{tc("donateNow")}</Button>
      </div>
    </article>
  );
}

export default function RamadanLandingPage({ locale, hijriYear, startDate, quickAmounts, zakatFitrPerPerson, doors, projects, lastYear, whatsappNumber }: RamadanLandingPageProps) {
  const t = useTranslations("ramadanLanding"), tc = useTranslations("common");
  // `format` converts a USD figure to the visitor's selected currency (the
  // same helper the wizard's `money()` and the quick-donate `customAmount`
  // use for admin-configured amounts and donor-typed ones alike) --
  // `formatLocal` must NOT be used here: it only relabels a number with the
  // new currency's symbol with no conversion, which would misprice every
  // amount on this page the moment a visitor picks a non-USD currency.
  const { format } = useMinbarMoney();
  const rtl = locale === "ar" || locale === "ur";
  const today = useMemo(() => ramadanDayToday(startDate), [startDate]);

  const [note, setNote] = useState("");
  const showNote = (message: string) => { setNote(message); if (typeof window !== "undefined") window.clearTimeout((showNote as unknown as { t?: number }).t); (showNote as unknown as { t?: number }).t = window.setTimeout(() => setNote(""), 4200); };

  const [quickRegion, setQuickRegion] = useState<"quds" | "gaza">("quds");
  const [quickAmount, setQuickAmount] = useState<number | "custom">(quickAmounts[1] ?? quickAmounts[0] ?? 50);
  const [customAmount, setCustomAmount] = useState("");
  const [quickProjectId, setQuickProjectId] = useState<string>("");
  const quickProjects = projects.filter((p) => p.region === quickRegion || p.region === "both");
  const quickValue = quickAmount === "custom" ? Math.max(0, Number(customAmount) || 0) : quickAmount;

  const [filter, setFilter] = useState<"all" | "quds" | "gaza">("all");
  const filteredProjects = projects.filter((p) => filter === "all" || p.region === filter || p.region === "both");

  const [selectedDay, setSelectedDay] = useState(() => today ?? 1);
  const selectedDoor = doors.find((d) => d.day === selectedDay) ?? null;
  // On a narrow screen the detail card sits ABOVE the door grid (the two-column
  // layout collapses to one column there, see .rl-doors-grid below). Tapping a
  // door near the bottom of the grid then updates a card that has already
  // scrolled off the top of the screen, invisible to whoever just tapped it
  // (caught by an automated reviewer on this PR, 2026-12-12). Scrolling the
  // detail card into view on every pick fixes that on mobile and is a no-op on
  // desktop, where the card is already visible (sticky, beside the grid).
  const doorDetailRef = useRef<HTMLDivElement>(null);
  const pickDoor = (day: number) => { setSelectedDay(day); doorDetailRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); };

  const [qadrOn, setQadrOn] = useState(false);
  const [qadrAmount, setQadrAmount] = useState(quickAmounts[0] ?? 25);

  const [zakatAmount, setZakatAmount] = useState("10000");
  const zakatDue = Math.max(0, Number(zakatAmount) || 0) * 0.025;

  const [fitrCount, setFitrCount] = useState(4);
  const fitrDue = fitrCount * zakatFitrPerPerson;

  const statCards = [
    { value: lastYear.meals, label: t("statMeals") },
    { value: lastYear.baskets, label: t("statBaskets") },
    { value: lastYear.zakatFamilies, label: t("statZakatFamilies") },
    { value: lastYear.fitrBeneficiaries, label: t("statFitr") },
  ];

  return (
    <main dir={rtl ? "rtl" : "ltr"} style={{ background: CREAM, color: NAVY, minHeight: "100vh" }}>
      <style>{RESPONSIVE_STYLE}</style>
      {note ? (
        <div role="status" style={{ position: "fixed", insetInlineEnd: 20, bottom: 20, zIndex: 50, maxWidth: 360, padding: "14px 18px", borderRadius: 14, background: NAVY, color: "#FFF6EA", fontSize: 14, fontWeight: 700, boxShadow: "0 18px 40px -20px rgba(0,0,0,.5)" }}>{note}</div>
      ) : null}

      {/* ── Hero: crescent, lanterns, quick-donate card ─────────────────── */}
      <section style={{ position: "relative", overflow: "hidden", background: `radial-gradient(130% 160% at 18% -10%, ${BRICK}22 0%, ${NAVY} 55%)`, color: "#FFF6EA" }}>
        <div aria-hidden="true" style={{ position: "absolute", insetInlineStart: 40, top: 36, opacity: 0.9 }}><Moon /></div>
        <div aria-hidden="true" style={{ position: "absolute", insetInlineEnd: "28%", top: 10, display: "flex", gap: 16 }}><Lantern height={70} /><Lantern height={48} /></div>
        <div className="rl-hero-grid" style={{ position: "relative", maxWidth: 1200, margin: "0 auto", padding: "88px 28px 64px", display: "grid", gap: 36, gridTemplateColumns: "minmax(0,1fr) 360px", alignItems: "start" }}>
          <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
            <span style={{ alignSelf: "flex-start", padding: "7px 14px", borderRadius: 999, border: "1px solid rgba(246,208,139,.5)", color: "#F6D08B", fontSize: 13.5, fontWeight: 700 }}>{t("heroBadge", { year: hijriYear })}</span>
            <h1 style={{ margin: 0, fontSize: "clamp(32px,4.4vw,52px)", lineHeight: 1.25, fontWeight: 900 }}>{t("heroTitle")} <span style={{ color: "#F6D08B" }}>{t("heroAccent")}</span></h1>
            <p style={{ margin: 0, maxWidth: "58ch", fontSize: 17, lineHeight: 1.95, color: "#E7D9C6" }}>{t("heroText")}</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 6 }}>
              <Button variant="primary" size="lg" href="#doors">{t("heroPickDoor")}</Button>
              <Button variant="outline" size="lg" href="#fitr">{t("heroZakatFitr")}</Button>
              <Button variant="outline" size="lg" href="#calc">{t("heroCalcZakat")}</Button>
            </div>
          </div>

          {/* Quick donate card */}
          <div style={{ background: CREAM, color: NAVY, borderRadius: 20, padding: 22, boxShadow: "0 30px 60px -28px rgba(0,0,0,.55)", display: "grid", gap: 14 }}>
            <b style={{ fontSize: 17 }}>{t("quickDonateTitle")}</b>
            <div role="tablist" aria-label={t("quickDonateRegionLabel")} style={{ display: "flex", borderRadius: 12, border: `1px solid ${LINE}`, overflow: "hidden" }}>
              {(["quds", "gaza"] as const).map((r) => (
                <button key={r} type="button" role="tab" aria-selected={quickRegion === r}
                  onClick={() => { setQuickRegion(r); setQuickProjectId(""); }}
                  style={{ flex: "1 1 0", padding: "10px 0", border: 0, cursor: "pointer", fontFamily: "inherit", fontWeight: 800, fontSize: 14, background: quickRegion === r ? NAVY : "transparent", color: quickRegion === r ? "#FFF6EA" : MUTED }}>
                  {r === "quds" ? t("regionQuds") : t("regionGaza")}
                </button>
              ))}
            </div>
            <label style={{ display: "grid", gap: 6, fontSize: 13, fontWeight: 800, color: MUTED }}>
              {t("quickDonateProjectLabel")}
              <select value={quickProjectId} onChange={(e) => setQuickProjectId(e.target.value)} style={{ height: 42, borderRadius: 10, border: `1px solid ${LINE}`, padding: "0 10px", fontFamily: "inherit", fontSize: 14, color: NAVY }}>
                <option value="">{t("quickDonateProjectAny")}</option>
                {quickProjects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
            </label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {quickAmounts.map((amount) => (
                <button key={amount} type="button" onClick={() => setQuickAmount(amount)}
                  style={{ flex: "1 1 64px", height: 42, borderRadius: 10, border: `1.5px solid ${quickAmount === amount ? RED : LINE}`, background: quickAmount === amount ? RED : "#fff", color: quickAmount === amount ? "#fff" : NAVY, fontFamily: "inherit", fontWeight: 900, fontSize: 14, cursor: "pointer" }}>
                  {format(amount)}
                </button>
              ))}
              <button type="button" onClick={() => setQuickAmount("custom")}
                style={{ flex: "1 1 64px", height: 42, borderRadius: 10, border: `1.5px solid ${quickAmount === "custom" ? RED : LINE}`, background: quickAmount === "custom" ? RED : "#fff", color: quickAmount === "custom" ? "#fff" : NAVY, fontFamily: "inherit", fontWeight: 900, fontSize: 14, cursor: "pointer" }}>
                {t("amountOther")}
              </button>
            </div>
            {quickAmount === "custom" ? (
              <input inputMode="decimal" value={customAmount} onChange={(e) => setCustomAmount(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0"
                style={{ height: 42, borderRadius: 10, border: `1px solid ${LINE}`, padding: "0 12px", fontFamily: "inherit", fontWeight: 800, fontSize: 15 }} />
            ) : null}
            <Button variant="primary" size="lg" full onClick={() => showNote(t("quickDonateNote", { amount: format(quickValue) }))}>
              {t("quickDonateCta", { amount: format(quickValue) })}
            </Button>
            <small style={{ color: MUTED, fontSize: 12, textAlign: "center" }}>{t("quickDonateTrust")}</small>
          </div>
        </div>

        {/* Trust row */}
        <div style={{ borderTop: "1px solid rgba(255,255,255,.12)", background: "rgba(0,0,0,.18)" }}>
          <div style={{ maxWidth: 1200, margin: "0 auto", padding: "16px 28px", display: "flex", flexWrap: "wrap", gap: 20, justifyContent: "space-between", fontSize: 13.5, fontWeight: 700, color: "#E7D9C6" }}>
            <span>{t("trustDocumented")}</span><span>{t("trustField")}</span><span>{t("trustLicensed")}</span><span>{t("trustReceipt")}</span>
          </div>
        </div>
      </section>

      {/* ── 30 doors ─────────────────────────────────────────────────────── */}
      <section id="doors" style={{ padding: "64px 0 56px" }}>
        <div style={{ maxWidth: 1200, margin: "0 auto", padding: "0 28px" }}>
          <span style={{ display: "inline-block", padding: "6px 12px", borderRadius: 999, background: "#FBEEDC", color: "#8C5512", fontSize: 13.5, fontWeight: 800 }}>{t("doorsEyebrow")}</span>
          <h2 style={{ margin: "14px 0 8px", fontSize: "clamp(26px,3vw,38px)", fontWeight: 900 }}>{t("doorsTitle")}</h2>
          <p style={{ margin: "0 0 26px", maxWidth: "70ch", color: MUTED, fontSize: 16, lineHeight: 1.9 }}>{t("doorsText")}</p>
          {/* Each door is linked to a real project (see `doors` in page.tsx); picking
              one opens that project right here, next to the calendar, instead of a
              toast that vanishes  matching the handoff PDF's "الباب 7" card
              (2026-12-12, per the owner: "ربط كل مشروع بيوم رمضان"). */}
          <div className="rl-doors-grid" style={{ display: "grid", gridTemplateColumns: "260px minmax(0,1fr)", gap: 20, alignItems: "start" }}>
            <div ref={doorDetailRef} style={{ position: "sticky", top: 16, scrollMarginTop: 16 }}>
              <span style={{ display: "block", marginBottom: 8, fontSize: 13, fontWeight: 800, color: MUTED }}>{t("doorLabel", { day: selectedDay })}</span>
              {selectedDoor?.project ? (
                <ProjectCard
                  project={selectedDoor.project}
                  t={t}
                  tc={tc}
                  compact
                  onDonate={() => showNote(t("doorNote", { day: selectedDay, project: selectedDoor.project!.title }))}
                />
              ) : (
                <div style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 18, padding: 22, color: MUTED, fontSize: 14, lineHeight: 1.8 }}>
                  {t("doorNoteEmpty", { day: selectedDay })}
                </div>
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(74px, 1fr))", gap: 10 }}>
              {doors.map((door) => {
                const isToday = today === door.day, last10 = door.day >= 21, isSelected = selectedDay === door.day;
                return (
                  <button key={door.day} type="button" aria-pressed={isSelected} onClick={() => pickDoor(door.day)}
                    style={{ display: "grid", gap: 2, placeItems: "center", height: 70, borderRadius: 14, cursor: "pointer", fontFamily: "inherit",
                      background: isToday ? RED : last10 ? "#FBEEDC" : "#fff", color: isToday ? "#fff" : NAVY,
                      border: isSelected ? `2px solid ${GOLD}` : isToday ? `2px solid ${RED}` : last10 ? `1px solid rgba(211,154,39,.5)` : `1px solid ${LINE}`,
                      boxShadow: isSelected ? `0 0 0 3px ${GOLD}33` : "none" }}>
                    <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.8 }}>{t("dayLabel")}</span>
                    <b style={{ fontSize: 20 }}>{door.day}</b>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ── Projects grid ────────────────────────────────────────────────── */}
      <section style={{ padding: "8px 0 64px" }}>
        <div style={{ maxWidth: 1200, margin: "0 auto", padding: "0 28px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 16, marginBottom: 22 }}>
            <div style={{ display: "grid", gap: 6, maxWidth: "58ch" }}>
              <h2 style={{ margin: 0, fontSize: "clamp(24px,2.8vw,32px)", fontWeight: 900 }}>{t("projectsTitle")}</h2>
              <p style={{ margin: 0, color: MUTED, fontSize: 14.5, lineHeight: 1.7 }}>{t("projectsSubtitle")}</p>
            </div>
            <div role="tablist" style={{ display: "flex", gap: 8 }}>
              {(["all", "quds", "gaza"] as const).map((f) => (
                <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
                  style={{ padding: "8px 16px", borderRadius: 999, border: `1px solid ${filter === f ? RED : LINE}`, background: filter === f ? RED : "#fff", color: filter === f ? "#fff" : NAVY, fontFamily: "inherit", fontWeight: 800, fontSize: 13.5, cursor: "pointer" }}>
                  {f === "all" ? t("filterAll") : f === "quds" ? t("regionQuds") : t("regionGaza")}
                </button>
              ))}
            </div>
          </div>
          {filteredProjects.length ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 20 }}>
              {filteredProjects.map((project) => (
                <ProjectCard key={project.id} project={project} t={t} tc={tc} onDonate={() => showNote(t("projectDonateNote", { project: project.title }))} />
              ))}
            </div>
          ) : <p style={{ color: MUTED }}>{t("projectsEmpty")}</p>}
        </div>
      </section>

      {/* ── Laylat al-Qadr ───────────────────────────────────────────────── */}
      <section style={{ background: NAVY, color: "#FFF6EA", padding: "64px 0" }}>
        <div className="rl-qadr-grid" style={{ maxWidth: 1200, margin: "0 auto", padding: "0 28px", display: "grid", gap: 28, gridTemplateColumns: "minmax(0,1fr) 420px", alignItems: "start" }}>
          <div style={{ display: "grid", gap: 14, alignContent: "start" }}>
            <blockquote style={{ margin: 0, fontFamily: "Amiri, serif", fontSize: 22, color: "#F6D08B" }}>﴿لَيْلَةُ الْقَدْرِ خَيْرٌ مِّنْ أَلْفِ شَهْرٍ﴾</blockquote>
            <figcaption style={{ margin: "-10px 0 0", fontSize: 12.5, color: "#EBCFB9" }}>{t("qadrVerseRef")}</figcaption>
            <h2 style={{ margin: 0, fontSize: "clamp(24px,2.8vw,32px)", fontWeight: 900 }}>{t("qadrTitle")}</h2>
            <p style={{ margin: 0, maxWidth: "60ch", color: "#E7D9C6", fontSize: 16, lineHeight: 1.9 }}>{t("qadrText")}</p>
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
                <span>{t("qadrAmountLabel")}</span>
                <select value={qadrAmount} onChange={(e) => setQadrAmount(Number(e.target.value))} style={{ height: 38, borderRadius: 8, border: "1px solid rgba(255,255,255,.3)", background: "transparent", color: "#FFF6EA", padding: "0 8px" }}>
                  {quickAmounts.map((a) => <option key={a} value={a} style={{ color: NAVY }}>{format(a)}</option>)}
                </select>
              </label>
              <Button variant="gold" onClick={() => { setQadrOn(true); showNote(t("qadrNote", { amount: format(qadrAmount) })); }}>
                {qadrOn ? t("qadrOnCta") : t("qadrCta")}
              </Button>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0,1fr))", gap: 8 }}>
            {Array.from({ length: 10 }, (_, i) => 21 + i).map((night) => {
              const witr = night % 2 === 1, qadr = night === 27;
              return (
                <div key={night} style={{ display: "grid", gap: 2, placeItems: "center", padding: "10px 4px", borderRadius: 10, background: qadr ? GOLD : "rgba(255,255,255,.07)", color: qadr ? NAVY : "#FFF6EA", border: witr && !qadr ? "1px solid rgba(246,208,139,.5)" : "1px solid transparent" }}>
                  <span style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.85 }}>{t("nightLabel")}</span>
                  <b style={{ fontSize: 17 }}>{night}</b>
                  {qadr ? <span style={{ fontSize: 9.5, fontWeight: 900 }}>{t("qadrNightTag")}</span> : witr ? <span style={{ fontSize: 9.5, fontWeight: 700, opacity: 0.85 }}>{t("witrTag")}</span> : null}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── Zakat calculators ────────────────────────────────────────────── */}
      <section id="calc" style={{ padding: "64px 0" }}>
        <div className="rl-calc-grid" style={{ maxWidth: 1200, margin: "0 auto", padding: "0 28px", display: "grid", gridTemplateColumns: "repeat(2, minmax(0,1fr))", gap: 24 }}>
          <div id="fitr" style={{ background: NAVY, color: "#FFF6EA", borderRadius: 18, padding: 26, display: "grid", gap: 14, alignContent: "start", scrollMarginTop: 96 }}>
            <b style={{ fontSize: 19 }}>{t("fitrTitle")}</b>
            <p style={{ margin: 0, color: "#E7D9C6", fontSize: 14, lineHeight: 1.8 }}>{t("fitrText")}</p>
            <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <span style={{ fontWeight: 800 }}>{t("fitrCountLabel")}</span>
              <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button type="button" onClick={() => setFitrCount((v) => Math.max(1, v - 1))} aria-label={t("fitrMinus")} style={{ width: 34, height: 34, borderRadius: 999, border: "1px solid rgba(255,255,255,.3)", background: "transparent", color: "#FFF6EA", fontSize: 18, cursor: "pointer" }}>−</button>
                <b style={{ minWidth: 24, textAlign: "center" }}>{fitrCount}</b>
                <button type="button" onClick={() => setFitrCount((v) => Math.min(30, v + 1))} aria-label={t("fitrPlus")} style={{ width: 34, height: 34, borderRadius: 999, border: "1px solid rgba(255,255,255,.3)", background: "transparent", color: "#FFF6EA", fontSize: 18, cursor: "pointer" }}>+</button>
              </span>
            </label>
            <span style={{ fontSize: 12.5, color: "#C9BBA6" }}>{t("fitrPerPerson", { amount: format(zakatFitrPerPerson) })}</span>
            {/* data-project: the real "زكاة فطرك لفلسطين" campaign this will check out
                against once it's published — see ZAKAT_FITR_PROJECT_ID above. */}
            <div data-project={ZAKAT_FITR_PROJECT_ID} style={{ display: "contents" }}>
              <Button variant="gold" size="lg" full onClick={() => showNote(t("fitrNote", { amount: format(fitrDue) }))}>{t("fitrCta", { amount: format(fitrDue) })}</Button>
            </div>
          </div>

          <div style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 18, padding: 26, display: "grid", gap: 14, alignContent: "start" }}>
            <b style={{ fontSize: 19 }}>{t("zakatTitle")}</b>
            <p style={{ margin: 0, color: MUTED, fontSize: 14, lineHeight: 1.8 }}>{t("zakatText")}</p>
            <label style={{ display: "grid", gap: 6 }}>
              <span style={{ fontWeight: 800, fontSize: 13 }}>{t("zakatAmountLabel")}</span>
              <input inputMode="decimal" value={zakatAmount} onChange={(e) => setZakatAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                style={{ height: 46, borderRadius: 10, border: `1px solid ${LINE}`, padding: "0 14px", fontFamily: "inherit", fontWeight: 800, fontSize: 16 }} />
            </label>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", padding: "12px 16px", borderRadius: 12, background: CREAM }}>
              <span style={{ fontSize: 13, fontWeight: 800, color: MUTED }}>{t("zakatDueLabel")}</span>
              <b style={{ fontSize: 24, color: "var(--green, #1F7A4D)" }}>{format(zakatDue)}</b>
            </div>
            <Button variant="primary" size="lg" full onClick={() => showNote(t("zakatNote", { amount: format(zakatDue) }))}>{t("zakatCta")}</Button>
            <a href={miaPath("zakat", locale)} style={{ fontSize: 13, fontWeight: 800, color: RED, textAlign: "center" }}>{t("zakatFullCalculator")}</a>
          </div>
        </div>
      </section>

      {/* ── Last Ramadan's giving ────────────────────────────────────────── */}
      <section style={{ padding: "8px 0 64px" }}>
        <div style={{ maxWidth: 1200, margin: "0 auto", padding: "0 28px" }}>
          <h2 style={{ margin: "0 0 22px", fontSize: "clamp(24px,2.8vw,32px)", fontWeight: 900 }}>{t("lastYearTitle")}</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 18 }}>
            {statCards.map((card) => (
              <div key={card.label} style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 16, padding: 22 }}>
                <StatMetric value={lastYear.verified ? card.value.toLocaleString(locale) : undefined} label={card.label} tone="red" verified={lastYear.verified} unverifiedLabel={tc("toBeVerified")} />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Closing CTA ──────────────────────────────────────────────────── */}
      <section style={{ background: RED, color: "#fff", padding: "40px 0" }}>
        <div style={{ maxWidth: 1200, margin: "0 auto", padding: "0 28px", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 18 }}>
          <div>
            <b style={{ fontSize: "clamp(20px,2.4vw,26px)" }}>{t("closingTitle")}</b>
            <p style={{ margin: "4px 0 0", color: "#F6E3D4", fontSize: 14 }}>{t("closingSubtitle")}</p>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Button variant="light" size="lg" href="#doors">{t("closingCta")}</Button>
            <Button variant="outline" size="lg" href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noopener noreferrer">{tc("contactWhatsApp")}</Button>
          </div>
        </div>
      </section>
    </main>
  );
}
