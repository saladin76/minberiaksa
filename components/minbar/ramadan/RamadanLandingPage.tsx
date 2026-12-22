"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import ProjectImage from "@/components/minbar/projects/ProjectImage";
import { useTranslations } from "next-intl";
import { miaPath } from "@/lib/minbar/routes";
import { Button, StatMetric } from "@/components/minbar/ds";
import { useMinbarMoney } from "@/hooks/useMinbarMoney";
import { useDonationAmount } from "@/hooks/useDonationAmount";
import { addToCart, type MinbarCartItem } from "@/lib/minbar/cart";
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

export type RamadanLandingProject = {
  id: string;
  /** What a basket row carries: checkout matches rows by slug, never by id. */
  slug: string;
  title: string; note: string; region: "quds" | "gaza" | "both";
  /** The card this project shares with others, as the team named it. Projects
   *  with the same name become one card with a region selector; empty means a
   *  card of its own. */
  group: string;
  /** The campaign's real cover photo, when it has one — the PDF handoff
   * draws a dome-shaped photo panel here; falls back to the drawn icon. */
  image: string | null;
  /** Alternate same-campaign images used only when the cover URL fails. */
  coverFallbacks?: string[];
  /** USD. `goal` null means an open-ended campaign: no bar, no percentage. */
  raised: number;
  goal: number | null;
  /* What "add to basket" puts in the row. These are the campaign's own figures
     from the dashboard, never a number this page invents: the admin's default
     amount, else the first of its suggested amounts, and the per-currency list
     so a donor giving in lira adds the lira figure the admin set. A campaign
     with none of them has no amount to add, and its card offers only
     "donate now", which opens the campaign's own page. */
  defaultDonationAmountUSD: number | null;
  suggestedAmounts: number[] | null;
  suggestedAmountsByCurrency: Record<string, number[]> | null;
};
export type RamadanLandingDoorView = { day: number; project: RamadanLandingProject | null };

export interface RamadanLandingPageProps {
  locale: string;
  hijriYear: number;
  startDate: string; // YYYY-MM-DD, 1 Ramadan
  quickAmounts: number[];
  /** Chips an admin set for a currency, shown as entered rather than converted. */
  quickAmountsByCurrency: Record<string, number[]>;
  zakatFitrPerPerson: number;
  zakatFitrByCurrency: Record<string, number>;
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
}
.rl-card { transition: transform .22s ease, box-shadow .22s ease, border-color .22s ease; }
.rl-card:hover { transform: translateY(-4px); box-shadow: 0 22px 40px -24px rgba(30,37,48,.28); border-color: ${GOLD}66; }
.rl-door:hover { border-color: ${GOLD} !important; }
@keyframes rl-twinkle { 0%, 100% { opacity: .25; transform: scale(.85); } 50% { opacity: .95; transform: scale(1.05); } }
.rl-star { animation: rl-twinkle 3.6s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .rl-star { animation: none; } }
`;

// A faint repeating eight-point star tile -- the one motif every section below
// borrows from, at very low opacity, so the whole page reads as one textile
// rather than flat color blocks (owner's ask: "روح رمضان" throughout, not only
// in the hero).
const IslamicPattern = ({ id, color, opacity = 1 }: { id: string; color: string; opacity?: number }) => (
  <svg aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity }}>
    <defs>
      <pattern id={id} width="54" height="54" patternUnits="userSpaceOnUse" patternTransform="rotate(15)">
        <g fill="none" stroke={color} strokeWidth="1">
          <path d="M27 2 L33 14 L46 10 L38 21 L50 27 L38 33 L46 44 L33 40 L27 52 L21 40 L8 44 L16 33 L4 27 L16 21 L8 10 L21 14 Z" />
        </g>
      </pattern>
    </defs>
    <rect width="100%" height="100%" fill={`url(#${id})`} />
  </svg>
);

// A handful of soft, independently-timed points of light for the two dark
// (night-sky) sections -- hero and Laylat al-Qadr. Fixed positions so the
// server-rendered markup matches the client on hydration.
const STAR_POSITIONS = [
  { x: "8%", y: "18%", s: 3, d: "0s" }, { x: "22%", y: "62%", s: 2, d: ".6s" },
  { x: "52%", y: "12%", s: 2.4, d: "1.2s" }, { x: "68%", y: "40%", s: 3, d: "1.8s" },
  { x: "84%", y: "70%", s: 2, d: ".3s" }, { x: "92%", y: "22%", s: 2.6, d: "2.1s" },
  { x: "38%", y: "80%", s: 2, d: "1.5s" }, { x: "14%", y: "42%", s: 2.2, d: "2.6s" },
];
const StarField = () => (
  <div aria-hidden="true" style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
    {STAR_POSITIONS.map((p, i) => (
      <span key={i} className="rl-star" style={{ position: "absolute", insetInlineStart: p.x, top: p.y, width: p.s, height: p.s, borderRadius: "50%", background: "#F6D08B", boxShadow: "0 0 6px 1px rgba(246,208,139,.7)", animationDelay: p.d }} />
    ))}
  </div>
);

// A thin repeating arch-and-finial silhouette -- the shape a mosque skyline or
// a lantern row reduces to -- used as a section seam so one scroll flows into
// the next instead of a hard color edge (between the night-sky sections and
// the cream ones).
const ArchDivider = ({ tone = NAVY }: { tone?: string }) => (
  <svg viewBox="0 0 120 16" preserveAspectRatio="none" aria-hidden="true" style={{ display: "block", width: "100%", height: 16 }}>
    <path d="M0 16 L0 10 Q6 0 12 10 Q18 0 24 10 Q30 0 36 10 Q42 0 48 10 Q54 0 60 10 Q66 0 72 10 Q78 0 84 10 Q90 0 96 10 Q102 0 108 10 Q114 0 120 10 L120 16 Z" fill={tone} />
  </svg>
);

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
    <circle cx="18" cy="30" r="3.2" fill="#FFF3D6" opacity="0.85" />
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
/**
 * One card. Given several projects the team gave the same card name, it shows
 * a Jerusalem / Gaza / both selector, and the badge, the price and the button
 * all follow the region chosen — each region being its own project, with its
 * own price and its own donations.
 */
function ProjectCard({ variants, t, tc, onDonate, onAdd, addedId, compact, format, formatPct, priceOf }: { variants: RamadanLandingProject[]; t: (key: string) => string; tc: (key: string) => string; onDonate: (project: RamadanLandingProject) => void; onAdd: (project: RamadanLandingProject) => void; addedId: string; compact?: boolean; format: (amount: number) => string; formatPct: (value: number) => string; priceOf: (project: RamadanLandingProject) => string }) {
  const [chosen, setChosen] = useState(variants[0]!.id);
  // A card the team regrouped must not be left pointing at a region it no
  // longer offers.
  const project = variants.find((variant) => variant.id === chosen) ?? variants[0]!;
  const added = addedId === `p${project.id}`;
  const price = priceOf(project);
  const regionLabel = project.region === "both" ? t("regionBoth") : project.region === "gaza" ? t("regionGaza") : t("regionQuds");
  const regionColor = project.region === "gaza" ? "#1F7A4D" : RED;
  // Open-ended campaigns (no `goal`) show no bar or percentage, same rule the
  // rest of the site follows for a goal-less project.
  const hasProgress = typeof project.goal === "number" && project.goal > 0;
  const pct = hasProgress ? Math.min(100, Math.round(((project.raised ?? 0) / (project.goal as number)) * 100)) : null;
  return (
    <article className="rl-card" style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 18, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      <div style={{ position: "relative", height: compact ? 96 : 118 }}>
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: project.image ? NAVY : `radial-gradient(120% 140% at 50% 120%, ${GOLD}26 0%, ${CREAM} 62%)`, borderRadius: "0 0 50% 50% / 0 0 38% 38%", overflow: "hidden", display: "grid", placeItems: "center" }}>
          {project.image ? (
            // The PDF handoff's own panel: the project's real cover photo inside
            // the same dome-cut shape the placeholder used, so a project with no
            // photo yet still reads as "this card's panel", not a broken image.
            <ProjectImage sources={[project.image, ...(project.coverFallbacks ?? [])]} alt="" width={360} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
          ) : (
            <>
              <IslamicPattern id={`rl-card-pat-${project.id}`} color={NAVY} opacity={0.07} />
              <span style={{ position: "relative" }}><ProjectRegionIcon region={project.region} /></span>
            </>
          )}
        </div>
        <span style={{ position: "absolute", insetInlineStart: 12, top: 12, padding: "3px 11px", borderRadius: 999, fontSize: 11.5, fontWeight: 800, background: regionColor, color: "#fff" }}>
          {regionLabel}
        </span>
      </div>
      <div style={{ padding: compact ? 16 : 18, display: "grid", gap: 10, flex: "1 1 auto" }}>
        <b style={{ fontSize: compact ? 15.5 : 17, lineHeight: 1.4 }}>{project.group || project.title}</b>
        <p style={{ margin: 0, color: MUTED, fontSize: 14, lineHeight: 1.75, flex: "1 1 auto" }}>{project.note}</p>
        {variants.length > 1 ? (
          <div role="group" aria-label={t("chooseRegion")} style={{ display: "flex", gap: 4, padding: 4, borderRadius: 999, background: CREAM, border: `1px solid ${LINE}` }}>
            {variants.map((variant) => {
              const on = variant.id === project.id;
              return (
                <button key={variant.id} type="button" aria-pressed={on} onClick={() => setChosen(variant.id)}
                  style={{ flex: 1, minHeight: 34, borderRadius: 999, border: "none", cursor: "pointer", fontFamily: "inherit", fontWeight: 800, fontSize: 12.5, background: on ? NAVY : "transparent", color: on ? "#fff" : NAVY }}>
                  {variant.region === "both" ? t("regionBoth") : variant.region === "gaza" ? t("regionGaza") : t("regionQuds")}
                </button>
              );
            })}
          </div>
        ) : null}
        {hasProgress ? (
          <div style={{ display: "grid", gap: 5 }}>
            <div style={{ height: 6, borderRadius: 999, background: LINE, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${pct}%`, borderRadius: 999, background: GOLD }} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: MUTED }}>
              <span><b style={{ color: NAVY }}>{format(project.raised ?? 0)}</b> {tc("raised")}</span>
              <span>{formatPct(pct as number)} {tc("goal")} {format(project.goal as number)}</span>
            </div>
          </div>
        ) : null}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, borderTop: `1px solid ${LINE}`, paddingTop: 12 }}>
          {price ? <span style={{ fontSize: 19, fontWeight: 900, color: NAVY }}>{price}</span> : <span />}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {/* The button says where the money goes, so the region stays on
                screen at the moment of deciding. */}
            <Button variant="primary" onClick={() => onDonate(project)}>
              {t(project.region === "both" ? "donateBoth" : project.region === "gaza" ? "donateGaza" : "donateQuds")}
            </Button>
            <Button variant="outline" onClick={() => onAdd(project)}>{added ? tc("addedToCart") : tc("addToCart")}</Button>
          </div>
        </div>
      </div>
    </article>
  );
}

export default function RamadanLandingPage({ locale, hijriYear, startDate, quickAmounts, quickAmountsByCurrency, zakatFitrPerPerson, zakatFitrByCurrency, doors, projects, lastYear, whatsappNumber }: RamadanLandingPageProps) {
  const t = useTranslations("ramadanLanding"), tc = useTranslations("common"), tGive = useTranslations("CardGive");
  // `format` converts a USD figure to the visitor's selected currency (the
  // same helper the wizard's `money()` and the quick-donate `customAmount`
  // use for admin-configured amounts and donor-typed ones alike) --
  // `formatLocal` must NOT be used here: it only relabels a number with the
  // new currency's symbol with no conversion, which would misprice every
  // amount on this page the moment a visitor picks a non-USD currency.
  /* `formatLocal` is used ONLY for an amount an admin entered in this very
     currency (the per-currency chips and Zakat al-Fitr below). Everything else
     on the page is a USD figure and must go through `format`, which converts;
     relabelling a USD number with a lira sign would misprice the page. */
  const { format, formatLocal, code, rate } = useMinbarMoney();
  // Each locale gets its own percent sign (and digit shapes) instead of the
  // hard-coded Arabic ٪, which read oddly on non-Arabic pages.
  const formatPct = (value: number) => new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(value / 100);
  const rtl = locale === "ar" || locale === "ur";
  const today = useMemo(() => ramadanDayToday(startDate), [startDate]);

  const [note, setNote] = useState("");
  const showNote = (message: string) => { setNote(message); if (typeof window !== "undefined") window.clearTimeout((showNote as unknown as { t?: number }).t); (showNote as unknown as { t?: number }).t = window.setTimeout(() => setNote(""), 4200); };

  /* The page now gives through the basket, the same way the project cards and
     the Zakat page do, instead of showing a note and charging nothing. A row
     carries the amount in USD and, when the donor gave a figure in their own
     currency, that figure too, so 1 TL stays 1 TL at checkout. */
  const router = useRouter();
  const { fromLocal, fromChip, labelOf, tooSmall, minLabel } = useDonationAmount();
  const [addedKey, setAddedKey] = useState("");
  const flashAdded = useCallback((key: string) => {
    setAddedKey(key);
    window.setTimeout(() => setAddedKey((current) => (current === key ? "" : current)), 1800);
  }, []);
  /**
   * One seam for every giving action on the page. `given` is what the donor
   * chose, as `useDonationAmount` describes it: a USD figure plus, when it came
   * from a typed amount or an admin's per-currency chip, the local one.
   * Returns false when there is nothing to give, so a caller can nudge instead
   * of sending an empty row to the basket.
   */
  const giveToCart = useCallback((
    target: Partial<MinbarCartItem>,
    given: { usd: number; local?: { amount: number; currency: string } },
    { typeKey = "project" as NonNullable<MinbarCartItem["typeKey"]>, freqKey = "once" as MinbarCartItem["freqKey"], go = false, addedKey: key = "" } = {},
  ) => {
    if (!(given.usd > 0) || tooSmall(given.usd, given.local)) return false;
    addToCart({ ...target, typeKey, freqKey, amount: given.usd, currency: "USD", ...(given.local ? { local: given.local } : {}) });
    if (go) { router.push(miaPath("cart", locale)); return true; }
    if (key) flashAdded(key);
    return true;
  }, [router, locale, tooSmall, flashAdded]);

  /* The chips, built the way a project's donate card builds its own: an
     admin's amounts for this currency are shown exactly as entered, and each
     chip still carries the USD figure the basket stores. With none set for the
     currency this is the old list, converted  which is what gave a Turkish
     visitor 5,148 / 10,295 / … / 154,431 lira to choose between. */
  const quickChips = useMemo(
    () => {
      const local = quickAmountsByCurrency?.[code];
      return local?.length && rate && rate > 0
        ? local.map((value) => ({ key: `l${value}`, label: formatLocal(value), given: fromChip({ usd: value / rate, local: value }) }))
        : quickAmounts.map((value) => ({ key: `u${value}`, label: format(value), given: fromChip({ usd: value }) }));
    },
    [quickAmountsByCurrency, quickAmounts, code, rate, format, formatLocal, fromChip],
  );

  /** "Donate now" opens the campaign's own page, where the real donate card
      offers its amounts, shares and frequencies. Nothing is invented here. */
  const goToProject = useCallback((project: RamadanLandingProject) => {
    router.push(miaPath("projectDetail", locale, project.slug));
  }, [router, locale]);
  /** "Add to basket" uses the campaign's own figure: the admin's amounts for
      this currency first, then the default amount, then the first suggested
      one. With none set there is nothing honest to add, so it opens the
      campaign's page instead of guessing. */
  const addProject = useCallback((project: RamadanLandingProject) => {
    const local = project.suggestedAmountsByCurrency?.[code];
    const given = local?.length && rate && rate > 0
      ? fromChip({ usd: local[0] / rate, local: local[0] })
      : (() => { const usd = project.defaultDonationAmountUSD ?? project.suggestedAmounts?.[0]; return usd ? fromChip({ usd }) : null; })();
    if (!given || !giveToCart({ projectId: project.slug, title: project.title }, given, { addedKey: `p${project.id}` })) goToProject(project);
  }, [code, rate, fromChip, giveToCart, goToProject]);

  /** The price a card shows: the campaign's own figure, in the visitor's
   *  currency when the admin set one there, else the dollar figure converted.
   *  A campaign with no amount set shows none rather than an invented one. */
  const priceOf = useCallback((project: RamadanLandingProject) => {
    const local = project.suggestedAmountsByCurrency?.[code];
    if (local?.length && rate && rate > 0) return formatLocal(local[0]!);
    const usd = project.defaultDonationAmountUSD ?? project.suggestedAmounts?.[0];
    return usd ? format(usd) : "";
  }, [code, rate, formatLocal, format]);

  /** Projects the team gave the same card name become one card; the rest keep
   *  a card of their own. Order follows the first time each name appears, so
   *  the grid reads in the order the team linked them. */
  const projectCards = useMemo(() => {
    const cards: RamadanLandingProject[][] = [];
    const byGroup = new Map<string, RamadanLandingProject[]>();
    for (const project of projects) {
      const group = (project.group || "").trim();
      if (!group) { cards.push([project]); continue; }
      const existing = byGroup.get(group);
      if (existing) { existing.push(project); continue; }
      const created = [project];
      byGroup.set(group, created);
      cards.push(created);
    }
    return cards;
  }, [projects]);

  const [quickRegion, setQuickRegion] = useState<"quds" | "gaza">("quds");
  const [quickKey, setQuickKey] = useState("");
  const [customAmount, setCustomAmount] = useState("");
  const [quickProjectId, setQuickProjectId] = useState<string>("");
  const quickProjects = projects.filter((p) => p.region === quickRegion || p.region === "both");
  /* The second chip opens selected, as it always did, but only once the rates
     have arrived  before that there is no chip to point at. */
  const activeQuickKey = quickChips.some((chip) => chip.key === quickKey)
    ? quickKey
    : quickChips[1]?.key || quickChips[0]?.key || "";
  const quickGiven = customAmount
    ? fromLocal(Math.max(0, Number(customAmount) || 0))
    : quickChips.find((chip) => chip.key === activeQuickKey)?.given ?? { usd: 0 };
  const quickValue = quickGiven.usd;

  const [filter, setFilter] = useState<"all" | "quds" | "gaza">("all");
  const filteredCards = projectCards
    .map((variants) => variants.filter((p) => filter === "all" || p.region === filter || p.region === "both"))
    .filter((variants) => variants.length > 0);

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

  const [qadrAmount, setQadrAmount] = useState<number>(0);

  /* A figure the donor types is in their own currency, as it is everywhere
     else on the site, so the zakat due comes back in that currency too. It
     used to be read as dollars while the whole page was printed in lira, with
     only a "(بالدولار)" label to say so: 10,000 lira of savings was answered
     with a zakat of 12,869 lira. */
  const [zakatAmount, setZakatAmount] = useState("10000");
  const zakatGiven = fromLocal(Math.max(0, Number(zakatAmount) || 0) * 0.025);
  const zakatDueLabel = labelOf(zakatGiven);

  /* Zakat al-Fitr per head: the admin's figure for this currency when set
     (the committee announces a round local amount before Ramadan), else the
     USD one, converted. */
  const [fitrCount, setFitrCount] = useState(4);
  const fitrLocalPerPerson = zakatFitrByCurrency?.[code];
  const fitrPerPersonLabel = fitrLocalPerPerson && rate && rate > 0 ? formatLocal(fitrLocalPerPerson) : format(zakatFitrPerPerson);
  const fitrLabel = fitrLocalPerPerson && rate && rate > 0 ? formatLocal(fitrLocalPerPerson * fitrCount) : format(zakatFitrPerPerson * fitrCount);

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
        <IslamicPattern id="rl-hero-pat" color="#F6D08B" opacity={0.05} />
        <StarField />
        <div aria-hidden="true" style={{ position: "absolute", insetInlineStart: 40, top: 36, opacity: 0.9 }}><Moon /></div>
        <div aria-hidden="true" style={{ position: "absolute", insetInlineEnd: "28%", top: 10, display: "flex", gap: 16 }}><Lantern height={70} /><Lantern height={48} /></div>
        <div aria-hidden="true" style={{ position: "absolute", insetInlineEnd: "8%", top: 120, opacity: 0.8 }}><Lantern height={36} /></div>
        <div className="rl-hero-grid" style={{ position: "relative", maxWidth: 1200, margin: "0 auto", padding: "88px 28px 64px", display: "grid", gap: 36, gridTemplateColumns: "minmax(0,1fr) 360px", alignItems: "start" }}>
          <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
            <span style={{ alignSelf: "flex-start", padding: "7px 14px", borderRadius: 999, border: "1px solid rgba(246,208,139,.5)", color: "#F6D08B", fontSize: 13.5, fontWeight: 700 }}>{t("heroBadge", { year: hijriYear })}</span>
            <h1 style={{ margin: 0, fontSize: "clamp(32px,4.4vw,52px)", lineHeight: 1.25, fontWeight: 900 }}>{t("heroTitle")} <span style={{ color: "#F6D08B" }}>{t("heroAccent")}</span></h1>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 6 }}>
              <Button variant="primary" size="lg" href="#doors">{t("heroPickDoor")}</Button>
              <Button variant="outline" size="lg" href="#fitr">{t("heroZakatFitr")}</Button>
              <Button variant="outline" size="lg" href="#calc">{t("heroCalcZakat")}</Button>
            </div>
          </div>

          {/* Quick donate card */}
          <div style={{ background: CREAM, color: NAVY, borderRadius: 20, padding: 22, boxShadow: "0 30px 60px -28px rgba(0,0,0,.55)", border: `1px solid ${GOLD}55`, display: "grid", gap: 14 }}>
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
              {quickChips.map((chip) => {
                const on = !customAmount && activeQuickKey === chip.key;
                return (
                  <button key={chip.key} type="button" aria-pressed={on} onClick={() => { setQuickKey(chip.key); setCustomAmount(""); }}
                    style={{ flex: "1 1 64px", height: 42, borderRadius: 10, border: `1.5px solid ${on ? RED : LINE}`, background: on ? RED : "#fff", color: on ? "#fff" : NAVY, fontFamily: "inherit", fontWeight: 900, fontSize: 14, cursor: "pointer" }}>
                    {chip.label}
                  </button>
                );
              })}
              <button type="button" aria-pressed={Boolean(customAmount)} onClick={() => { setQuickKey(""); setCustomAmount(customAmount || "0"); }}
                style={{ flex: "1 1 64px", height: 42, borderRadius: 10, border: `1.5px solid ${customAmount ? RED : LINE}`, background: customAmount ? RED : "#fff", color: customAmount ? "#fff" : NAVY, fontFamily: "inherit", fontWeight: 900, fontSize: 14, cursor: "pointer" }}>
                {t("amountOther")}
              </button>
            </div>
            {customAmount ? (
              <input inputMode="decimal" autoFocus value={customAmount === "0" ? "" : customAmount} onChange={(e) => setCustomAmount(e.target.value.replace(/[^0-9.]/g, "") || "0")} placeholder="0"
                aria-label={t("amountOther")}
                style={{ height: 42, borderRadius: 10, border: `1px solid ${LINE}`, padding: "0 12px", fontFamily: "inherit", fontWeight: 800, fontSize: 15 }} />
            ) : null}
            {/* The destination: the project the donor picked, else the region's
                first project, so "any urgent project" still lands somewhere
                real rather than on a row checkout would drop. */}
            <Button variant="primary" size="lg" full disabled={!(quickValue > 0)} onClick={() => {
              const target = quickProjects.find((p) => p.id === quickProjectId) ?? quickProjects[0];
              if (!target) return;
              if (!giveToCart({ projectId: target.slug, title: target.title }, quickGiven, { go: true })) showNote(tGive("minAmount", { amount: minLabel }));
            }}>
              {t("quickDonateCta", { amount: labelOf(quickGiven) })}
            </Button>
            <small style={{ color: MUTED, fontSize: 12, textAlign: "center" }}>{t("quickDonateTrust")}</small>
          </div>
        </div>

        {/* Trust row */}
        <div style={{ position: "relative", borderTop: "1px solid rgba(255,255,255,.12)", background: "rgba(0,0,0,.18)" }}>
          <div style={{ maxWidth: 1200, margin: "0 auto", padding: "16px 28px", display: "flex", flexWrap: "wrap", gap: 20, justifyContent: "space-between", fontSize: 13.5, fontWeight: 700, color: "#E7D9C6" }}>
            <span>{t("trustDocumented")}</span><span>{t("trustField")}</span><span>{t("trustLicensed")}</span><span>{t("trustReceipt")}</span>
          </div>
        </div>
        <div style={{ position: "relative" }}><ArchDivider tone={CREAM} /></div>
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
                  variants={[selectedDoor.project]}
                  t={t}
                  tc={tc}
                  format={format}
                  formatPct={formatPct}
                  compact
                  onDonate={goToProject}
                  onAdd={addProject}
                  addedId={addedKey}
                  priceOf={priceOf}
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
                  <button key={door.day} type="button" aria-pressed={isSelected} onClick={() => pickDoor(door.day)} className="rl-door"
                    style={{ position: "relative", display: "grid", gap: 2, placeItems: "center", height: 70, borderRadius: 14, cursor: "pointer", fontFamily: "inherit", transition: "transform .15s ease",
                      background: isToday ? RED : last10 ? "#FBEEDC" : "#fff", color: isToday ? "#fff" : NAVY,
                      border: isSelected ? `2px solid ${GOLD}` : isToday ? `2px solid ${RED}` : last10 ? `1px solid rgba(211,154,39,.5)` : `1px solid ${LINE}`,
                      boxShadow: isSelected ? `0 0 0 3px ${GOLD}33` : "none" }}>
                    {isToday ? (
                      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 120 120" fill="none" style={{ position: "absolute", top: -7, insetInlineEnd: -6 }}>
                        <path d="M78 24a42 42 0 1 0 14 64A34 34 0 1 1 78 24z" fill={GOLD} />
                      </svg>
                    ) : null}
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
          {filteredCards.length ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 20 }}>
              {filteredCards.map((variants) => (
                <ProjectCard key={variants[0]!.id} variants={variants} t={t} tc={tc} format={format} formatPct={formatPct} priceOf={priceOf} onDonate={goToProject} onAdd={addProject} addedId={addedKey} />
              ))}
            </div>
          ) : <p style={{ color: MUTED }}>{t("projectsEmpty")}</p>}
        </div>
      </section>

      {/* ── Laylat al-Qadr ───────────────────────────────────────────────── */}
      <section style={{ position: "relative", overflow: "hidden", background: NAVY, color: "#FFF6EA", padding: "64px 0" }}>
        <IslamicPattern id="rl-qadr-pat" color="#F6D08B" opacity={0.05} />
        <StarField />
        <div className="rl-qadr-grid" style={{ position: "relative", maxWidth: 1200, margin: "0 auto", padding: "0 28px", display: "grid", gap: 28, gridTemplateColumns: "minmax(0,1fr) 420px", alignItems: "start" }}>
          <div style={{ display: "grid", gap: 14, alignContent: "start" }}>
            <blockquote style={{ margin: 0, fontFamily: "Amiri, serif", fontSize: 22, color: "#F6D08B" }}>﴿لَيْلَةُ الْقَدْرِ خَيْرٌ مِّنْ أَلْفِ شَهْرٍ﴾</blockquote>
            <figcaption style={{ margin: "-10px 0 0", fontSize: 12.5, color: "#EBCFB9" }}>{t("qadrVerseRef")}</figcaption>
            <h2 style={{ margin: 0, fontSize: "clamp(24px,2.8vw,32px)", fontWeight: 900 }}>{t("qadrTitle")}</h2>
            <p style={{ margin: 0, maxWidth: "60ch", color: "#E7D9C6", fontSize: 16, lineHeight: 1.9 }}>{t("qadrText")}</p>
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
                <span>{t("qadrAmountLabel")}</span>
                <select value={qadrAmount} onChange={(e) => setQadrAmount(Number(e.target.value))} style={{ height: 38, borderRadius: 8, border: "1px solid rgba(255,255,255,.3)", background: "transparent", color: "#FFF6EA", padding: "0 8px" }}>
                  {quickChips.map((chip) => <option key={chip.key} value={chip.given.usd} style={{ color: NAVY }}>{chip.label}</option>)}
                </select>
              </label>
              <Button variant="gold" onClick={() => router.push(miaPath("ramadanSchedule", locale))}>
                {t("qadrCta")}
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
        <div style={{ position: "relative" }}><ArchDivider tone={CREAM} /></div>
      </section>

      {/* ── Zakat calculators ────────────────────────────────────────────── */}
      <section id="calc" style={{ padding: "64px 0" }}>
        <div className="rl-calc-grid" style={{ maxWidth: 1200, margin: "0 auto", padding: "0 28px", display: "grid", gridTemplateColumns: "repeat(2, minmax(0,1fr))", gap: 24 }}>
          <div id="fitr" className="rl-card" style={{ position: "relative", overflow: "hidden", background: NAVY, color: "#FFF6EA", borderRadius: 18, padding: 26, display: "grid", gap: 14, alignContent: "start", scrollMarginTop: 96, border: "1px solid transparent" }}>
            <IslamicPattern id="rl-fitr-pat" color="#F6D08B" opacity={0.06} />
            <div style={{ position: "relative", display: "grid", gap: 14, alignContent: "start" }}>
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
              <span style={{ fontSize: 12.5, color: "#C9BBA6" }}>{t("fitrPerPerson", { amount: fitrPerPersonLabel })}</span>
              {/* data-project: the real "زكاة فطرك لفلسطين" campaign this will check out
                  against once it's published — see ZAKAT_FITR_PROJECT_ID above. */}
              <div data-project={ZAKAT_FITR_PROJECT_ID} style={{ display: "contents" }}>
                <Button variant="gold" size="lg" full onClick={() => router.push(miaPath("zakat", locale))}>{t("fitrCta", { amount: fitrLabel })}</Button>
              </div>
            </div>
          </div>

          <div className="rl-card" style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 18, padding: 26, display: "grid", gap: 14, alignContent: "start" }}>
            <b style={{ fontSize: 19 }}>{t("zakatTitle")}</b>
            <p style={{ margin: 0, color: MUTED, fontSize: 14, lineHeight: 1.8 }}>{t("zakatText")}</p>
            <label style={{ display: "grid", gap: 6 }}>
              <span style={{ fontWeight: 800, fontSize: 13 }}>{t("zakatAmountLabel")}</span>
              <input inputMode="decimal" value={zakatAmount} onChange={(e) => setZakatAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                style={{ height: 46, borderRadius: 10, border: `1px solid ${LINE}`, padding: "0 14px", fontFamily: "inherit", fontWeight: 800, fontSize: 16 }} />
            </label>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", padding: "12px 16px", borderRadius: 12, background: CREAM }}>
              <span style={{ fontSize: 13, fontWeight: 800, color: MUTED }}>{t("zakatDueLabel")}</span>
              <b style={{ fontSize: 24, color: "var(--green, #1F7A4D)" }}>{zakatDueLabel}</b>
            </div>
            <Button variant="primary" size="lg" full onClick={() => router.push(miaPath("zakat", locale))}>{t("zakatCta")}</Button>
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
              <div key={card.label} className="rl-card" style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 16, padding: 22 }}>
                <StatMetric value={lastYear.verified ? card.value.toLocaleString(locale) : undefined} label={card.label} tone="red" verified={lastYear.verified} unverifiedLabel={tc("toBeVerified")} />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Closing CTA ──────────────────────────────────────────────────── */}
      <section style={{ position: "relative", overflow: "hidden", background: RED, color: "#fff", padding: "40px 0" }}>
        <IslamicPattern id="rl-closing-pat" color="#fff" opacity={0.06} />
        <div style={{ position: "relative", maxWidth: 1200, margin: "0 auto", padding: "0 28px", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 18 }}>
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
