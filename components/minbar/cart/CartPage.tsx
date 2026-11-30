"use client";

import { mixedCartNotice } from "@/lib/donations/mixed-cart-copy";
import { useQuietFloatingButtons } from "@/hooks/useQuietFloatingButtons";
import { decimalAmount } from "@/lib/minbar/numeric-input";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/minbar/ds";
import { CheckoutSteps, type CheckoutStep } from "@/components/minbar/cart/CheckoutSteps";
import { miaPath } from "@/lib/minbar/routes";
import { useMinbarCart } from "@/hooks/useMinbarCart";
import { useMinbarMoney } from "@/hooks/useMinbarMoney";
import { useDonationAmount, useHealLegacyRows } from "@/hooks/useDonationAmount";
import { useShareWording } from "@/hooks/useShareWording";
import { sharePriceFor } from "@/hooks/useProjectPricing";
import {
  cartHasRecurring,
  canToggleCartMonthly,
  toggleCartMonthly,
  clearTeamSupport,
  readTeamSupportChoice,
  readTeamSupportLocal,
  readTeamSupportRecurring,
  teamSupportIsRecurring,
  writeTeamSupport,
  writeTeamSupportRecurring,
  type MinbarCartItem,
} from "@/lib/minbar/cart";
import { fetchGlobalSettings, getCachedGlobalSettings, type GlobalSettings } from "@/lib/global-settings-client";
import { resolveFinalTeamSupportAmounts } from "@/lib/campaign/suggested-team-support";
import { resolveUpsellAmounts } from "@/lib/minbar/cart-upsell";
import { niceLocalAmount } from "@/lib/minbar/nice-amount";
import type { MinbarProject } from "@/lib/minbar/projects";
import type { MinbarCategoryTitle } from "@/lib/minbar/category-page";

/**
 * Giving basket  ported from `Minbar/السلة.dc.html`.
 *
 * The governing contract (`DEVELOPER_HANDOFF` § Cart Localization):
 *
 *   CART = LIVE LOCALIZED REFERENCE · CONFIRMED ORDER = IMMUTABLE SNAPSHOT
 *
 * So every row's title is resolved **at render time** from the active locale:
 * `projectId` → the project list → the stored title as a last resort. Switching
 * language re-resolves the labels and must never add, remove, reorder or edit a
 * row. A raw key or `undefined` must never reach the screen.
 *
 * `[BACKEND-INTEGRATION]`: this is client-controlled data. The server
 * re-resolves every id and recomputes amount, currency and availability when the
 * order is created  what is shown here is display state, never the basis for a
 * charge.
 *
 * `[DESIGN-CONTRACT]`: below 760px the rows become cards rather than a table.
 * That is an approved decision; the table is not to be reinstated on mobile.
 */

/**
 * Cross-sell rows, from `Component.DEFAULT_SUGGESTIONS`  the fallback when
 * the dashboard (`/dashboard/cart-settings`) has not chosen campaigns.
 */
const SUGGESTIONS = [
  { id: "field-team", key: "upsell_field_team", amounts: [50, 75, 100] },
  { id: "waqf-share-quds", key: "upsell_waqf_share_quds", amounts: [50, 75, 100] },
  { id: "quran-quds", key: "upsell_quran_quds", amounts: [50, 75, 100] },
  { id: "friday-transport", key: "upsell_friday_transport", amounts: [50, 75, 100] },
] as const;

/** Frequency id → its label key in the `cart` namespace. */
const FREQ_LABEL: Record<string, string> = {
  once: "freqOnce",
  daily: "freqDaily",
  friday: "freqFriday",
  monthly: "freqMonthly",
};

/** Donation type id → its label key in the `cart` namespace. */
const TYPE_LABEL: Record<string, string> = {
  project: "typeProject",
  zakat: "typeZakat",
  waqf: "typeWaqf",
  recurring: "typeRecurring",
  extra: "typeExtra",
};

export default function CartPage({ projects, categories }: { projects: MinbarProject[]; categories: MinbarCategoryTitle[] }) {
  useQuietFloatingButtons();
  const locale = useLocale();
  const t = useTranslations("cart");
  const tCommon = useTranslations("common");
  const tProjects = useTranslations("projects");
  const tCert = useTranslations("certificates");
  const tTeam = useTranslations("TeamSupport");
  const { format, formatNumber, formatLocal, code, rate, currency } = useMinbarMoney();
  const { fromLocal, tooSmall, lineTooSmall, minLocal, minLabel, lineValue, formatLine, inLocal } = useDonationAmount();
  const tGive = useTranslations("CardGive");
  /* The upsell row whose amount was under the $1 floor, to say so under it. */
  const [upsellMinHint, setUpsellMinHint] = useState<string | null>(null);
  const { unitWordFor, countLabelFor } = useShareWording();
  const { items, replace, remove, hydrated } = useMinbarCart();
  useHealLegacyRows(items, replace, hydrated);

  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [customUpsell, setCustomUpsell] = useState<Record<string, string>>({});

  /* "Support the team"  asked once here, for the whole basket, and sent
     with the order (`lib/minbar/cart.ts` § Team support). The admin switch
     and the quick-pick amounts come from the global settings; until they
     arrive the step is not drawn rather than drawn with placeholder amounts. */
  const [settings, setSettings] = useState<GlobalSettings | null>(() => getCachedGlobalSettings());
  /* `null` until the donor answers  an amount or "no thanks". The checkout
     button waits for that answer; nothing is pre-selected on their behalf. */
  const [teamSupport, setTeamSupport] = useState<number | null>(null);
  const teamAmount = teamSupport ?? 0;
  const [teamLocal, setTeamLocal] = useState<ReturnType<typeof readTeamSupportLocal>>();
  const teamLabel = teamLocal?.currency === code ? formatLocal(teamLocal.amount, { maximumFractionDigits: 2 }) : format(teamAmount, { maximumFractionDigits: 2 });
  const supportReady = code === "USD" || (rate != null && rate > 0);
  const [customTeam, setCustomTeam] = useState("");
  /* Recurring basket: with every instalment (default) or once. */
  const [teamRecurringChoice, setTeamRecurringChoice] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    fetchGlobalSettings().then((s) => {
      if (live && s) setSettings(s);
    });
    const choice = readTeamSupportChoice();
    setTeamSupport(choice);
    setTeamLocal(readTeamSupportLocal());
    setTeamRecurringChoice(readTeamSupportRecurring());
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    const value = readTeamSupportChoice();
    const local = readTeamSupportLocal();
    if (value !== null && value > 0 && supportReady) setCustomTeam(String(Math.round((local?.currency === code ? local.amount : value * (rate ?? 1)) * 100) / 100));
  }, [code, rate, supportReady]);
  const chooseTeamRecurring = (value: boolean) => {
    writeTeamSupportRecurring(value);
    setTeamRecurringChoice(value);
  };

  /* The cross-sell rows: the dashboard's chosen campaigns, resolved against
     the published project list (a campaign no longer published drops out),
     else the handoff's generic suggestions. */
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const upsellProjects = useMemo(
    () =>
      (settings?.cartUpsell.items ?? [])
        .map((item) => {
          const project = projectById.get(item.campaignId);
          /* A per-currency exception is in the visitor's money; the base list is USD. */
          const local = code !== "USD" && Boolean(item.byCurrency[code]?.length);
          return project ? { project, amounts: resolveUpsellAmounts(item, currency), local } : null;
        })
        .filter((row): row is { project: MinbarProject; amounts: number[]; local: boolean } => row !== null),
    [settings, projectById, currency, code]
  );
  const teamSupportEnabled = settings?.teamSupportEnabled !== false;
  /* A dollar suggestion shown in another currency is rounded to a figure a
     person would pick (1,271 ₺ → 1,250 ₺) and added as that local amount, so
     what the button says is what the basket holds. */
  const upsellPick = (value: number, local: boolean) => {
    if (local || code === "USD" || !rate || rate <= 0) return { label: local ? formatLocal(value) : format(value), amount: value, typed: false };
    const rounded = niceLocalAmount(value * rate);
    return { label: formatLocal(rounded), amount: rounded, typed: true };
  };
  const teamAmounts = useMemo(
    () => {
      const values = resolveFinalTeamSupportAmounts(currency, null, settings?.suggestedTeamSupport ?? null);
      const localOverride = code !== "USD" && Boolean(settings?.suggestedTeamSupport?.byCurrency[code]?.length);
      return localOverride ? supportReady ? values.map(value => value / (rate as number)) : [] : values;
    },
    [currency, settings, code, rate, supportReady]
  );
  const chooseTeamSupport = (amount: number) => {
    const value = Number.isFinite(amount) && amount > 0 ? amount : 0;
    const local = value > 0 && code !== "USD" && settings?.suggestedTeamSupport?.byCurrency[code]?.length && supportReady
      ? { amount: Math.round(value * (rate as number) * 100) / 100, currency: code } : undefined;
    writeTeamSupport(value, local);
    setTeamLocal(local);
    setTeamSupport(value);
    if (!teamAmounts.includes(value)) setCustomTeam(value > 0 ? String(Math.round(value * (rate ?? 1) * 100) / 100) : "");
    else setCustomTeam("");
  };
  /* Team support is optional: an unanswered choice is treated as no extra support for checkout. */
  const recurringBasket = cartHasRecurring(items);

  /* A row added from the cross-sell block: scroll it into view and let it
     glow for a moment, so the donor sees where it went. */
  const [addedIndex, setAddedIndex] = useState<number | null>(null);
  const addedTimer = useRef<number | null>(null);
  const announceAdded = (index: number) => {
    setAddedIndex(index);
    if (addedTimer.current) window.clearTimeout(addedTimer.current);
    addedTimer.current = window.setTimeout(() => setAddedIndex(null), 2600);
  };
  useEffect(() => {
    if (addedIndex === null) return;
    const row = document.getElementById(`cart-row-${addedIndex}`);
    row?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [addedIndex]);
  const teamRecurring = teamSupportIsRecurring(items, teamRecurringChoice);

  /** Project slug → its shares setup, for rows given as a number of shares. */
  const sharesBySlug = useMemo(() => new Map(projects.map((p) => [p.slug, p.shares])), [projects]);
  const sharesOf = (item: MinbarCartItem) => (item.projectId ? sharesBySlug.get(item.projectId) ?? null : null);

  /** Project slug → its title in the active locale. */
  const titleBySlug = useMemo(
    () => new Map(projects.map((p) => [p.slug, p.title])),
    [projects]
  );
  /** Category id → its title in the active locale. */
  const categoryTitleById = useMemo(() => new Map(categories.map((c) => [c.id, c.title])), [categories]);

  /**
   * Resolve a row's display title, live, in this order:
   *   projectId  → the CMS title for this locale
   *   categoryId → the category's name for this locale
   *   titleKey   → the translated interface label (generic destinations)
   *   title      → the stored legacy string
   * The last step is what keeps an unresolved v1 row visible instead of blank.
   */
  const resolveTitle = (item: MinbarCartItem): string => {
    if (item.projectId) {
      const fromCms = titleBySlug.get(item.projectId);
      if (fromCms) return fromCms;
    }
    if (item.categoryId) {
      const fromCms = categoryTitleById.get(item.categoryId);
      if (fromCms) return fromCms;
    }
    /* A waqf row names its unit, count and endower  the same line the
       certificate will carry  resolved live in the reader's language. */
    if (item.waqf) {
      const unit = item.waqf.unit === "meter" ? tCert("meterUnitTitle") : tCert("shareUnitTitle");
      return `${unit} × ${item.waqf.count}${item.waqf.donorName ? `  ${tCert("inNameOf")} ${item.waqf.donorName}` : ""}`;
    }
    if (item.titleKey) {
      if (t.has(item.titleKey)) return t(item.titleKey);
      if (tCommon.has(item.titleKey)) return tCommon(item.titleKey);
    }
    return item.title ?? "";
  };

  const metaLine = (item: MinbarCartItem): string =>
    [
      item.shareCount ? countLabelFor(sharesOf(item), item.shareCount, formatNumber(item.shareCount)) : "",
      item.typeKey && item.typeKey !== "extra" && TYPE_LABEL[item.typeKey] && t.has(TYPE_LABEL[item.typeKey])
        ? t(TYPE_LABEL[item.typeKey])
        : "",
      FREQ_LABEL[item.freqKey] && t.has(FREQ_LABEL[item.freqKey]) ? t(FREQ_LABEL[item.freqKey]) : "",
      /* A gifted row says whom it is for  the recipient is told once the
         payment settles, with a certificate in their name. */
      item.gift?.recipientName ? tTeam("giftedTo", { name: item.gift.recipientName }) : "",
    ]
      .filter(Boolean)
      .join(" · ");

  /**
   * One total, in the visitor's currency: a line given in that currency counts
   * as given (1 TL is 1 TL), every other line and the team support (both USD)
   * are converted at the page's rate  the rule the order is charged by. The
   * rows used to be grouped by their stored currency code, which put the
   * team support in a total of its own.
   */
  const totalLabel = useMemo(() => {
    const team = teamSupportEnabled && teamAmount > 0 ? teamAmount : 0;
    if (!inLocal) return format(items.reduce((sum, item) => sum + item.amount, 0) + team, { maximumFractionDigits: 2 });
    return formatLocal(items.reduce((sum, item) => sum + lineValue(item), 0) + lineValue({ amount: team, local: teamLocal }), { maximumFractionDigits: 2 });
  }, [items, teamAmount, teamLocal, teamSupportEnabled, inLocal, format, formatLocal, lineValue]);

  /* With the $1 floor on, a row under it holds the checkout until it is raised. */
  const belowMinimum = items.some(lineTooSmall);
  const raiseToMinimum = (index: number) => {
    if (minLocal == null) return;
    const raised = inLocal ? fromLocal(minLocal) : { usd: minLocal };
    replace(items.map((item, i) => (i === index ? { ...item, amount: raised.usd, currency: "USD", local: "local" in raised ? raised.local : undefined, shareCount: undefined } : item)));
  };

  const recurringOn = items.some((x) => x._autoMonthly);
  const showRecurringNudge = items.length > 0 && items.every(item => item.freqKey === "once" || item._autoMonthly);

  /* One click converts every one-time row to monthly, and the same click undoes
     it. Only `freqKey` changes  no rows are created, removed or reordered. */
  const toggleRecurring = () => {
    replace(
      items.map((item) => {
        if (!recurringOn && item.freqKey === "once") return { ...item, freqKey: "monthly" as const, _autoMonthly: true };
        if (recurringOn && item._autoMonthly) {
          const next = { ...item, freqKey: "once" as const };
          delete next._autoMonthly;
          return next;
        }
        return item;
      })
    );
  };

  const toggleMonthly = (index: number) => {
    replace(
      items.map((item, i) =>
        i === index ? toggleCartMonthly(item) : item
      )
    );
  };

  const commitEdit = (index: number) => {
    if (!supportReady) return;
    const value = Number(draft);
    /* A shares row is edited as a count and re-priced from the share price, so
       its amount can never drift from count × price. A row whose campaign no
       longer sells shares is edited as a plain amount and loses its count. */
    const edited = (item: MinbarCartItem): MinbarCartItem => {
      const shares = item.shareCount ? sharesOf(item) : null;
      const price = sharePriceFor(shares, code, rate, format, formatLocal);
      if (shares && price) return Number.isInteger(value) ? { ...item, shareCount: value, amount: value * price.usd } : item;
      const given = fromLocal(value);
      return { ...item, amount: given.usd, currency: "USD", local: given.local, shareCount: undefined };
    };
    if (value > 0) replace(items.map((item, i) => (i === index ? edited(item) : item)));
    setEditing(null);
    setDraft("");
  };

  const addSuggestion = (id: string, key: string, amount: number, local = false) => {
    if (local && !supportReady) return;
    if (!(amount > 0)) return;
    const given = local ? fromLocal(amount) : { usd: amount };
    if (tooSmall(given.usd, "local" in given ? given.local : undefined)) {
      setUpsellMinHint(id);
      return;
    }
    setUpsellMinHint(null);
    replace([
      ...items,
      { titleKey: key, typeKey: "extra", freqKey: "once", amount: given.usd, currency: "USD", ...("local" in given && given.local ? { local: given.local } : {}), upsellId: id },
    ]);
    announceAdded(items.length);
  };

  /* A configured campaign becomes an ordinary project row, in the active
     currency, so checkout sends it as a campaign line like any other. */
  /* `local`: the figure is in the visitor's currency (their exception list, or
     typed), stored as its USD value plus the exact figure. Otherwise USD. */
  const addProjectSuggestion = (project: MinbarProject, amount: number, local: boolean) => {
    if (local && !supportReady) return;
    if (!(amount > 0)) return;
    const given = local ? fromLocal(amount) : { usd: amount };
    if (tooSmall(given.usd, "local" in given ? given.local : undefined)) {
      setUpsellMinHint(project.id);
      return;
    }
    setUpsellMinHint(null);
    replace([
      ...items,
      { projectId: project.slug, typeKey: "project", freqKey: "once", amount: given.usd, currency: "USD", ...("local" in given && given.local ? { local: given.local } : {}), upsellId: project.id },
    ]);
    announceAdded(items.length);
  };

  /* `add(amount, typed)`: a typed figure is always in the visitor's currency. */
  type UpsellRow = { id: string; label: string; amounts: readonly number[]; localAmounts: boolean; add: (amount: number, typed?: boolean) => void };
  const upsellRows: UpsellRow[] = upsellProjects.length
    ? upsellProjects.map(({ project, amounts, local }) => ({
        id: project.id,
        label: project.title,
        amounts,
        localAmounts: local,
        add: (amount: number, typed?: boolean) => addProjectSuggestion(project, amount, local || Boolean(typed)),
      }))
    : SUGGESTIONS.map((s) => ({ id: s.id, label: t(s.key), amounts: s.amounts, localAmounts: false, add: (amount: number, typed?: boolean) => addSuggestion(s.id, s.key, amount, Boolean(typed)) }));

  /* The donor can move on once the basket is payable. Confirmation comes
     after paying, so it is never a jump from here. */
  const canCheckout = hydrated && items.length > 0 && !belowMinimum;
  const steps: CheckoutStep[] = [
    { n: 1, label: t("stepCart"), current: true, enabled: true },
    { n: 2, label: t("stepDetails"), href: miaPath("checkout", locale), current: false, enabled: canCheckout },
    { n: 3, label: t("stepConfirm"), current: false, enabled: false },
  ];

  return (
    <div style={{ position: "relative" }}>
      <section style={{ padding: "16px 0 6px" }}>
        <CheckoutSteps id="cart-steps" steps={steps} />
      </section>

      <section style={{ padding: "16px 0 14px" }}>
        <div style={{ maxWidth: 1240, margin: "0 auto", padding: "0 24px" }}>
          <h1 style={{ margin: 0, fontSize: "clamp(24px,2.8vw,32px)", fontWeight: 900 }}>{t("pageTitle")}</h1>
        </div>
      </section>

      {/* Before hydration the cart contents are unknown to the server, so the
          page holds its shape rather than flashing the empty state. */}
      {!hydrated ? (
        <section style={{ padding: "0 0 70px" }}>
          <div aria-busy="true" style={{ maxWidth: 1240, margin: "0 auto", padding: "0 24px", minHeight: 320, display: "grid", gap: 14 }}>
            {[0, 1].map((row) => (
              <div key={row} style={{ display: "grid", gap: 10, padding: 18, background: "#fff", border: "1px solid var(--border)", borderRadius: 12 }}>
                <span style={{ display: "block", width: "55%", height: 14, borderRadius: 6, background: "rgba(16,33,43,.08)", animation: "mia-pulse 1.4s ease-in-out infinite" }} />
                <span style={{ display: "block", width: "32%", height: 12, borderRadius: 6, background: "rgba(16,33,43,.06)", animation: "mia-pulse 1.4s ease-in-out infinite" }} />
                <span style={{ display: "block", width: "100%", height: 44, borderRadius: 10, background: "rgba(16,33,43,.05)", animation: "mia-pulse 1.4s ease-in-out infinite" }} />
              </div>
            ))}
          </div>
        </section>
      ) : items.length ? (
        <section style={{ padding: "0 0 70px" }}>
          <div id="cart-grid" style={{ maxWidth: 1240, margin: "0 auto", padding: "0 24px", display: "grid", gridTemplateColumns: "minmax(0,1.2fr) minmax(0,.8fr)", gap: 40, alignItems: "start" }}>
            <div style={{ display: "grid", gap: 26, minWidth: 0, alignContent: "start" }}>
              <div style={{ display: "grid", gap: 0, background: "#fff", border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden", boxShadow: "0 10px 30px rgba(16,33,43,.06)" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "15px 22px", background: "var(--navy)", color: "#fff" }}>
                  <b style={{ display: "inline-flex", alignItems: "center", gap: 9, fontSize: 14.5, fontWeight: 900 }}>
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="var(--gold)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="9" cy="21" r="1" />
                      <circle cx="20" cy="21" r="1" />
                      <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
                    </svg>
                    {t("itemsHeading")}
                  </b>
                  <span style={{ flex: "0 0 auto", minWidth: 26, height: 26, padding: "0 8px", display: "grid", placeItems: "center", borderRadius: 999, background: "var(--gold)", color: "#10212B", fontSize: 13, fontWeight: 900 }}>
                    {items.length}
                  </span>
                </div>

                {items.map((item, index) => {
                  const isEditing = editing === index;
                  const isMonthly = item.freqKey === "monthly";
                  return (
                    <div
                      key={`${item.projectId ?? item.titleKey ?? item.title}-${index}`}
                      id={`cart-row-${index}`}
                      className={`cart-row${addedIndex === index ? " is-added" : ""}`}
                    >
                      <b className="c-title" style={{ gridColumn: 1, minWidth: 0, fontSize: 15.5, overflowWrap: "anywhere", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        {item.projectId && titleBySlug.has(item.projectId) ? (
                          <Link href={miaPath("projectDetail", locale, encodeURIComponent(item.projectId))} className="underline decoration-transparent underline-offset-4 hover:decoration-current focus-visible:decoration-current">{resolveTitle(item)}</Link>
                        ) : resolveTitle(item)}
                        {addedIndex === index ? (
                          <span className="cart-added-badge" role="status">
                            {tCommon("added")}
                          </span>
                        ) : null}
                      </b>
                      <span className="c-meta" style={{ gridColumn: 1, gridRow: 2, display: "flex", alignItems: "center", gap: 8, minWidth: 0, overflowWrap: "anywhere", fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>
                        {metaLine(item)}
                      </span>
                      {lineTooSmall(item) ? (
                        <span role="alert" className="cart-min-warn" style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, fontSize: 12.5, fontWeight: 800, color: "var(--red)" }}>
                          {tGive("belowMinRow", { amount: minLabel })}
                          <button type="button" onClick={() => raiseToMinimum(index)} style={{ height: 28, padding: "0 12px", borderRadius: 999, border: "1px solid var(--red)", background: "rgba(169,52,40,.06)", color: "var(--red)", fontFamily: "inherit", fontSize: 12, fontWeight: 900, cursor: "pointer" }}>
                            {tGive("raiseToMin", { amount: minLabel })}
                          </button>
                        </span>
                      ) : null}

                      <span className="c-ctl" style={{ gridColumn: 2, gridRow: "1 / span 2", display: "inline-flex", alignItems: "center", gap: 8 }}>
                        {isEditing ? (
                          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <input
                              value={draft}
                              onChange={(e) => setDraft(decimalAmount(e.target.value))}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") commitEdit(index);
                                if (e.key === "Escape") setEditing(null);
                              }}
                              inputMode="decimal"
                              dir="ltr"
                              autoFocus
                              aria-label={tCommon("editAmount")}
                              style={{ width: 96, height: 36, padding: "0 10px", border: "1px solid var(--border)", borderRadius: 8, fontFamily: "inherit", fontSize: 13.5, fontWeight: 800, color: "var(--deep)", boxSizing: "border-box", unicodeBidi: "isolate" }}
                            />
                            {item.shareCount && sharesOf(item) ? (
                              <span style={{ fontSize: 12.5, fontWeight: 800, color: "var(--muted)", whiteSpace: "nowrap" }}>
                                {unitWordFor(sharesOf(item), Number(draft) || 2)}
                              </span>
                            ) : null}
                            <button type="button" onClick={() => commitEdit(index)} aria-label={tCommon("add")} className="cart-ok" style={iconBtn("var(--green)", "rgba(31,122,77,.08)")}>
                              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M20 6 9 17l-5-5" />
                              </svg>
                            </button>
                            <button type="button" onClick={() => setEditing(null)} aria-label={tCommon("close")} className="cart-cancel" style={iconBtn("var(--red)", "rgba(169,52,40,.06)")}>
                              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                                <path d="M18 6 6 18M6 6l12 12" />
                              </svg>
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="cart-amt-btn"
                            disabled={!supportReady}
                            onClick={() => {
                              setEditing(index);
                              setDraft(String(item.shareCount && sharesOf(item) ? item.shareCount : Math.round(lineValue(item) * 100) / 100));
                            }}
                            title={tCommon("editAmount")}
                            aria-label={tCommon("editAmount")}
                            style={{ display: "inline-flex", alignItems: "stretch", background: "#fff", border: "1px solid rgba(16,33,43,.16)", borderRadius: 10, cursor: "pointer", padding: 0, overflow: "hidden", transition: "all .18s cubic-bezier(.22,.61,.36,1)" }}
                          >
                            <span dir="ltr" style={{ unicodeBidi: "isolate", display: "inline-flex", alignItems: "center", padding: "0 14px", height: 40, fontSize: 16.5, fontWeight: 900, whiteSpace: "nowrap", color: "var(--deep)", fontVariantNumeric: "tabular-nums" }}>
                              {supportReady ? formatLocal(lineValue(item), { maximumFractionDigits: 2 }) : formatLine(item)}
                            </span>
                            <span aria-hidden="true" style={{ display: "grid", placeItems: "center", width: 34, background: "rgba(211,154,39,.14)", borderInlineStart: "1px solid rgba(211,154,39,.35)", color: "var(--gold)" }}>
                              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                              </svg>
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => toggleMonthly(index)}
                          disabled={!canToggleCartMonthly(item)}
                          title={!canToggleCartMonthly(item) ? t(FREQ_LABEL[item.freqKey]) : undefined}
                          className="cart-monthly"
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            height: 32,
                            padding: "0 11px",
                            borderRadius: 999,
                            border: `1px solid ${isMonthly ? "var(--green)" : "rgba(16,33,43,.18)"}`,
                            background: isMonthly ? "rgba(31,122,77,.1)" : "#fff",
                            color: isMonthly ? "var(--green)" : "var(--muted)",
                            fontFamily: "inherit",
                            fontSize: 12,
                            fontWeight: 800,
                            whiteSpace: "nowrap",
                            cursor: canToggleCartMonthly(item) ? "pointer" : "not-allowed",
                            opacity: canToggleCartMonthly(item) ? 1 : .45,
                            transition: "all .18s ease",
                          }}
                        >
                          <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M17 2v4H7a4 4 0 0 0-4 4M7 22v-4h10a4 4 0 0 0 4-4" />
                          </svg>
                          {isMonthly ? t("monthlyActive") : t("makeMonthly")}
                        </button>
                      </span>

                      <button
                        type="button"
                        className="c-del"
                        onClick={() => remove(index)}
                        aria-label={tCommon("remove")}
                        title={tCommon("remove")}
                        style={{ gridColumn: 3, gridRow: "1 / span 2", width: 36, height: 36, display: "grid", placeItems: "center", border: "1px solid var(--border)", borderRadius: 8, background: "transparent", color: "var(--muted)", cursor: "pointer", alignSelf: "center" }}
                      >
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7" />
                        </svg>
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Cross-sell */}
              <div style={{ position: "relative", overflow: "hidden", display: "grid", gap: 14, padding: 22, background: "var(--sand)", border: "1px dashed rgba(211,154,39,.55)", borderRadius: 12 }}>
                <span
                  aria-hidden="true"
                  data-aqsa-pattern=""
                  style={{ position: "absolute", inset: 0, backgroundImage: "url('/minbar/assets/patterns/aqsa-white-pattern.webp')", backgroundRepeat: "repeat", backgroundSize: "260px 260px", opacity: 0.04, pointerEvents: "none" }}
                />
                <b style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: 10, fontSize: 16, fontWeight: 900, color: "var(--deep)" }}>
                  <span aria-hidden="true" style={{ flex: "0 0 auto", display: "grid", placeItems: "center", width: 26, height: 26, borderRadius: 8, background: "rgba(211,154,39,.18)", color: "var(--gold)" }}>
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </span>
                  {t("upsellHeading")}
                </b>

                <div id="upsell-rail" style={{ position: "relative", display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 10 }}>
                  {upsellRows.map((suggestion) => (
                    <div
                      key={suggestion.id}
                      className="upsell-card"
                      style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", alignItems: "stretch", gap: 10, padding: "14px 16px", background: "#fff", border: "1px solid var(--border)", borderRadius: 10, transition: "all .18s ease" }}
                    >
                      <b className="upsell-title" style={{ minWidth: 0, display: "inline-flex", alignItems: "flex-start", gap: 9, fontSize: 14, fontWeight: 900, lineHeight: 1.65, color: "var(--deep)", overflowWrap: "anywhere" }}>
                        <span aria-hidden="true" style={{ flex: "0 0 auto", width: 5, height: 5, background: "var(--gold)", transform: "rotate(45deg)", marginTop: 8 }} />
                        {suggestion.label}
                      </b>
                      <div className="upsell-amounts">
                        {suggestion.amounts.map((value) => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => { const pick = upsellPick(value, suggestion.localAmounts); suggestion.add(pick.amount, pick.typed); }}
                            className="upsell-amt"
                            disabled={suggestion.localAmounts && !supportReady}
                            style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 4, minWidth: 0, height: 44, padding: "0 10px", borderRadius: 999, border: "1px solid var(--border)", background: "#fff", color: "var(--deep)", fontFamily: "inherit", fontSize: 13, fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap", transition: "all .18s ease" }}
                          >
                            <span aria-hidden="true" style={{ fontWeight: 900 }}>+</span>
                            <span dir="ltr" style={{ unicodeBidi: "isolate" }}>{upsellPick(value, suggestion.localAmounts).label}</span>
                          </button>
                        ))}
                      </div>
                      <div className="upsell-actions">
                        <input
                          value={customUpsell[suggestion.id] ?? ""}
                          disabled={!supportReady}
                          onChange={(e) => setCustomUpsell((c) => ({ ...c, [suggestion.id]: decimalAmount(e.target.value) }))}
                          inputMode="decimal"
                          placeholder={t("suggestedAmount")}
                          aria-label={t("suggestedAmount")}
                          className="upsell-custom-input"
                          style={{ flex: "1 1 auto", width: "auto", minWidth: 0, height: 44, padding: "0 12px", borderRadius: 999, border: "1px dashed rgba(211,154,39,.65)", background: "#fff", fontFamily: "inherit", fontSize: 13, fontWeight: 800, color: "var(--deep)", boxSizing: "border-box" }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            suggestion.add(Number(customUpsell[suggestion.id]), true);
                            setCustomUpsell((c) => ({ ...c, [suggestion.id]: "" }));
                          }}
                          aria-label={tCommon("add")}
                          className="upsell-add"
                          disabled={!supportReady}
                          style={{ flex: "0 0 auto", width: 44, height: 44, display: "grid", placeItems: "center", borderRadius: 999, border: 0, background: "var(--red)", color: "#fff", cursor: "pointer", transition: "all .18s ease" }}
                        >
                          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
                            <path d="M12 5v14M5 12h14" />
                          </svg>
                        </button>
                      </div>
                      {upsellMinHint === suggestion.id ? (
                        <span role="alert" style={{ fontSize: 12.5, fontWeight: 800, color: "var(--red)" }}>
                          {tGive("minAmount", { amount: minLabel })}
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Summary */}
            <div id="cart-summary" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 18, padding: 28, background: "var(--sand)", borderRadius: 16, position: "sticky", top: 92, width: "100%", boxSizing: "border-box", minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900 }}>{t("summary")}</h2>
              <div style={{ display: "grid", gap: 10, paddingBottom: 16, borderBottom: "1px solid var(--border)", minWidth: 0 }}>
                {items.map((item, index) => (
                  <span key={index} style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13.5, color: "var(--muted)", minWidth: 0 }}>
                    <span title={resolveTitle(item)} style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {resolveTitle(item)}
                    </span>
                    <span dir="ltr" style={{ unicodeBidi: "isolate", flex: "0 0 auto", fontWeight: 800, color: "var(--deep)" }}>
                      {supportReady ? formatLocal(lineValue(item), { maximumFractionDigits: 2 }) : formatLine(item)}
                    </span>
                  </span>
                ))}
                {teamSupportEnabled && teamAmount > 0 ? (
                  <span style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13.5, color: "var(--muted)", minWidth: 0 }}>
                    <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {teamRecurring ? tTeam("chosenRecurring", { amount: teamLabel }) : tTeam("chosen", { amount: teamLabel })}
                    </span>
                    <span dir="ltr" style={{ unicodeBidi: "isolate", flex: "0 0 auto", fontWeight: 800, color: "var(--deep)" }}>
                      {teamLabel}
                    </span>
                  </span>
                ) : null}
              </div>

              <span style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", fontSize: 15, fontWeight: 800, color: "var(--deep)" }}>
                {t("totalForCurrency", { currency: code })}
                <span dir="ltr" style={{ unicodeBidi: "isolate", fontSize: 24, fontWeight: 900 }}>
                  {totalLabel}
                </span>
              </span>

              {showRecurringNudge && <button
                type="button"
                onClick={toggleRecurring}
                data-on={recurringOn ? "1" : "0"}
                className="cart-recurring"
                style={{
                  display: "grid",
                  gap: 10,
                  padding: "16px 18px",
                  borderRadius: 12,
                  border: `1px solid ${recurringOn ? "var(--gold)" : "rgba(255,255,255,.14)"}`,
                  background: "var(--deep)",
                  cursor: "pointer",
                  fontFamily: "inherit",
                  textAlign: "start",
                  transition: "border-color .18s ease",
                }}
              >
                <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, width: "100%" }}>
                  <b style={{ fontSize: 15.5, fontWeight: 900, color: "#fff", lineHeight: 1.45, minWidth: 0 }}>{t("recurringNudgeEyebrow")}</b>
                  <span
                    aria-hidden="true"
                    style={{
                      flex: "0 0 auto",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: recurringOn ? "flex-end" : "flex-start",
                      width: 44,
                      height: 24,
                      padding: 3,
                      borderRadius: 999,
                      background: recurringOn ? "var(--green)" : "rgba(255,255,255,.22)",
                      transition: "background .2s ease",
                    }}
                  >
                    <span style={{ width: 18, height: 18, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,.3)" }} />
                  </span>
                </span>
                <span style={{ display: "block", width: "100%", height: 1, background: "rgba(255,255,255,.12)" }} />
                <span style={{ fontSize: 12.5, fontWeight: 800, color: "var(--gold)", lineHeight: 1.7, textWrap: "balance" }}>{t("recurringNudge")}</span>
                <span style={{ fontSize: "clamp(9.5px, 2.7vw, 11.5px)", fontWeight: 600, color: "rgba(255,255,255,.6)", lineHeight: 1.7, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
                  {t("recurringNudgeText")}
                </span>
              </button>}

              {/* Support the team  once per basket, before checkout. With a
                  recurring row it rides along with every instalment; with a
                  one-time basket it is charged once. Hidden by the admin switch. */}
              {settings && teamSupportEnabled ? (
                <div
                  id="cart-team-support"
                  style={{ display: "grid", gap: 10, padding: "16px 18px", borderRadius: 12, background: "#fff", border: "1px solid rgba(211,154,39,.45)" }}
                >
                  <b style={{ fontSize: 15, fontWeight: 900, color: "var(--deep)" }}>{tTeam("title")}</b>
                  <span style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.7 }}>{tTeam("lead")}</span>
                  <div className="cart-team-options" style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                    <button
                      type="button"
                      onClick={() => chooseTeamSupport(0)}
                      aria-pressed={teamSupport === 0}
                      style={teamPill(teamSupport === 0)}
                    >
                      {tTeam("noThanks")}
                    </button>
                    {teamAmounts.map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => chooseTeamSupport(value)}
                        disabled={!supportReady}
                        aria-pressed={teamSupport === value}
                        style={teamPill(teamSupport === value)}
                      >
                        <span dir="ltr" style={{ unicodeBidi: "isolate" }}>{format(value)}</span>
                      </button>
                    ))}
                    <input
                      value={customTeam}
                      disabled={!supportReady}
                      onChange={(e) => {
                        const next = decimalAmount(e.target.value);
                        setCustomTeam(next);
                        const n = Number(next);
                        if (n > 0 && supportReady) {
                          const given = fromLocal(n);
                          writeTeamSupport(given.usd, given.local);
                          setTeamLocal(given.local);
                          setTeamSupport(given.usd);
                        } else {
                          /* An emptied field is no answer  the question stands. */
                          clearTeamSupport();
                          setTeamLocal(undefined);
                          setTeamSupport(null);
                        }
                      }}
                      inputMode="decimal"
                      dir="ltr"
                      placeholder={`${tTeam("customAmount")} (${code})`}
                      aria-label={`${tTeam("customAmount")} (${code})`}
                      style={{ flex: "0 1 auto", width: "11ch", minWidth: "8ch", height: 44, padding: "0 10px", borderRadius: 999, border: `1px dashed ${teamAmount > 0 && !teamAmounts.includes(teamAmount) ? "var(--green)" : "rgba(211,154,39,.65)"}`, background: "#fff", fontFamily: "inherit", fontSize: 13, fontWeight: 800, color: "var(--deep)", boxSizing: "border-box" }}
                    />
                  </div>
                  {/* A recurring basket lets the donor decide whether the
                      support rides along with each instalment or is paid once. */}
                  {recurringBasket && teamAmount > 0 ? (
                    <div className="cart-team-recurring-options" style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                      <button type="button" onClick={() => chooseTeamRecurring(true)} aria-pressed={teamRecurring} style={teamPill(teamRecurring)}>
                        {tTeam("billWithPlan")}
                      </button>
                      <button type="button" onClick={() => chooseTeamRecurring(false)} aria-pressed={!teamRecurring} style={teamPill(!teamRecurring)}>
                        {tTeam("billOnce")}
                      </button>
                    </div>
                  ) : null}
                  <span style={{ fontSize: 12, fontWeight: 700, color: teamRecurring ? "var(--green)" : "var(--muted)", lineHeight: 1.6 }}>
                    {teamRecurring ? tTeam("recurringNote") : tTeam("oneTimeNote")}
                  </span>
                </div>
              ) : null}

              {items.some(item => item.freqKey === "once") && items.some(item => item.freqKey !== "once") ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm leading-7 text-emerald-900">{mixedCartNotice(locale)}</p> : null}
              {belowMinimum ? (
                <>
                  <Button variant="primary" full disabled style={{ whiteSpace: "nowrap", height: 52, opacity: 0.55, boxShadow: "none", cursor: "not-allowed" }}>
                    {t("checkout")}
                  </Button>
                  <span role="status" style={{ marginTop: -8, textAlign: "center", fontSize: 12.5, fontWeight: 800, color: "var(--red)", lineHeight: 1.6 }}>
                    {tGive("belowMinCheckout", { amount: minLabel })}
                  </span>
                </>
              ) : (
                <Button variant="primary" href={miaPath("checkout", locale)} full style={{ whiteSpace: "nowrap", height: 52 }}>
                  {t("checkout")}
                </Button>
              )}
              {/* Phones: the total and the way on stay in view (Clarity, 22 Nov: 46% never reached the button above). */}
              {!belowMinimum ? (
                <div className="cart-sticky-pay">
                  <span className="cart-sticky-total">{totalLabel}</span>
                  <Button variant="primary" href={miaPath("checkout", locale)} aria-label={`${t("checkout")} · ${totalLabel}`} style={{ whiteSpace: "nowrap", height: 48 }}>
                    {t("checkout")}
                  </Button>
                </div>
              ) : null}
              <Link href={miaPath("projects", locale)} className="cart-add-another" style={{ textAlign: "center", fontSize: 13, fontWeight: 800, color: "var(--muted)", transition: "color .15s ease" }}>
                {t("addAnother")}
              </Link>
            </div>
          </div>
        </section>
      ) : (
        <section style={{ padding: "30px 0 100px" }}>
          <div style={{ maxWidth: 600, margin: "0 auto", padding: "0 24px", display: "grid", justifyItems: "center", gap: 16, textAlign: "center" }}>
            <span style={{ display: "grid", placeItems: "center", width: 64, height: 64, borderRadius: "50%", background: "var(--sand)", color: "var(--muted)" }}>
              <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m4 8 2 11h12l2-11H4Z" />
                <path d="m9 8 3-4 3 4M9 12v3M15 12v3" />
              </svg>
            </span>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 900 }}>{t("emptyTitle")}</h2>
            <p style={{ margin: 0, color: "var(--muted)", fontSize: 15, lineHeight: 1.85 }}>{t("emptyText")}</p>
            <Button variant="primary" href={miaPath("projects", locale)} style={{ whiteSpace: "nowrap" }}>
              {tProjects("allProjects")}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

const teamPill = (on: boolean): CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  height: 34,
  padding: "0 13px",
  borderRadius: 999,
  border: `1px solid ${on ? "var(--green)" : "var(--border)"}`,
  background: on ? "rgba(31,122,77,.1)" : "#fff",
  color: on ? "var(--green)" : "var(--deep)",
  fontFamily: "inherit",
  fontSize: 13,
  fontWeight: 800,
  cursor: "pointer",
  whiteSpace: "nowrap",
  transition: "all .18s ease",
});

const iconBtn = (color: string, background: string): CSSProperties => ({
  width: 32,
  height: 32,
  display: "grid",
  placeItems: "center",
  border: `1px solid ${color}`,
  borderRadius: 8,
  background,
  color,
  cursor: "pointer",
  transition: "transform .15s ease, background .15s ease",
});

