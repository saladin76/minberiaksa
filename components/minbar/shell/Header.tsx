"use client";
import { ORG } from "@/lib/minbar/org";
import { profileHref } from "@/lib/minbar/profile-navigation";
/* eslint-disable @next/next/no-img-element -- dynamic CMS/category images and the existing brand asset intentionally use raw img tags. */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { CURRENCY_CHOICE_COOKIE, resolveCurrency } from "@/lib/minbar/locale-currency";
import Cookies from "js-cookie";
import { useLocale, useTranslations } from "next-intl";
import { LOCALES, SUPPORTED_LOCALES, localeDirection } from "@/lib/locales";
import { SUPPORTED_CURRENCY_OPTIONS } from "@/lib/supported-currencies";
import { CURRENCY_COOKIE_UPDATED_EVENT } from "@/components/CurrencyFromUrlSync";
import { miaCanonicalPath, miaPath, type MinbarRoute } from "@/lib/minbar/routes";
import { useMinbarCartCount } from "@/hooks/useMinbarCart";
import { CART_BUMP_EVENT, CART_TARGET_ATTR } from "@/lib/minbar/cart-feedback";
import { useMinbarLabel } from "@/hooks/useMinbarLabel";
import type { NavCategory } from "@/lib/minbar/categories";
import type { NavSuperCategory } from "@/lib/minbar/super-category";
import HeaderSearch from "./HeaderSearch";
import { imageSrcSet, imageUrl } from "@/lib/minbar/image-url";

/**
 * Site header  ported from `Minbar/Header.dc.html`.
 *
 * Carries the main navigation, the language picker (19 languages; ar and ur are
 * RTL), the currency picker (14 currencies), the cart icon and the account icon.
 *
 * Notes carried over from the handoff:
 *  - Every icon is drawn SVG matched to its function  no icon font, no emoji.
 *    "All pages" is a 2×2 apps grid rather than a hamburger because it opens a
 *    page index, not a side nav.
 *  - Presence of a language in the picker does not mean its content is
 *    complete; the dot beside each name reflects body-translation status.
 *  - The cart badge reads the shared cart store and updates immediately via
 *    `mia:basket-updated`, plus the standard `storage` event so a second tab
 *    stays in step.
 *  - The spacer below the fixed header is measured from its real height with a
 *    ResizeObserver, never a fixed number  the header grows and shrinks with
 *    the language, the back button and the viewport, and any constant either
 *    overshoots or covers the top of the content.
 *
 * Backend/dashboard hooks left as-is from the handoff:
 *  - `linkOverrides` lets the marketing team retarget any nav label from the
 *    dashboard without touching code; anything not in the map keeps its default.
 *  - the account icon routes to the donor account when signed in and to sign-in
 *    otherwise (`[AUTH-INTEGRATION]`).
 */

/** Main navigation. `[route, i18n key in the navigation namespace]`. */
const NAV: ReadonlyArray<readonly [MinbarRoute, string]> = [
  ["projects", "projects"],
  ["aqsa", "aqsa"],
  ["zakat", "zakat"],
  ["waqf", "waqf"],
  ["recurring", "recurring"],
  ["reports", "reports"],
  ["blog", "blog"],
];

/** The "all pages" index, grouped exactly as `Component.MENU_GROUPS`. */
const MENU_GROUPS: ReadonlyArray<{
  titleKey: string;
  items: ReadonlyArray<readonly [MinbarRoute, string]>;
}> = [
  {
    titleKey: "groupDonate",
    items: [
      ["projects", "allProjects"],
      ["zakat", "zakat"],
      ["zakatCalculator", "zakatCalculator"],
      ["waqf", "waqf"],
      ["recurring", "recurring"],
      ["bankAccounts", "bankAccounts"],
    ],
  },
  {
    titleKey: "groupJerusalemAqsa",
    items: [
      ["aqsa", "aqsa"],
      ["jerusalem", "jerusalem"],
      ["reports", "reports"],
      ["ibadanProject", "ibadanProject"],
    ],
  },
  {
    titleKey: "groupKnowledge",
    items: [
      ["blog", "blog"],
      ["news", "news"],
      ["publications", "publications"],
      ["programs", "programs"],
      ["courses", "courses"],
      ["zenkiCourse", "zenkiCourse"],
    ],
  },
  {
    titleKey: "groupFoundation",
    items: [
      ["about", "about"],
      ["contact", "contact"],
      ["volunteer", "volunteer"],
      ["partner", "partner"],
    ],
  },
];

const CURRENCY_SYMBOLS: Record<string, string> = Object.fromEntries(
  SUPPORTED_CURRENCY_OPTIONS.map((c) => [c.code, c.symbol])
);

export interface HeaderProps {
  /** Route key of the current page, so its nav link shows the active rule. */
  active?: MinbarRoute;
  /** Organisation contact details. Sourced from the dashboard in production. */
  whatsappNumber?: string;
  /**
   * Dashboard-editable link overrides, keyed by navigation i18n key:
   * `{ zakat: "/ar/zakat-new" }`. Anything absent keeps its default route.
   */
  linkOverrides?: Record<string, string>;
  /** Whether a donor session exists  drives where the account icon points. */
  signedIn?: boolean;
  /** An ADMIN session gets a direct door to the dashboard beside the account icon. */
  isAdmin?: boolean;
  /**
   * Active project categories. When present, the "projects" nav item opens a
   * dropdown of them, and the "all pages" index lists them for the widths
   * where the nav is hidden.
   */
  categories?: NavCategory[];
  /** Published super categories (programmes), shown above the categories in both menus. */
  superCategories?: NavSuperCategory[];
  /** Whether the Ramadan scheduling page is switched on for visitors (dashboard: "تفعيل صفحة جدولة رمضان"). */
  ramadanEnabled?: boolean;
}

export default function Header({
  active,
  linkOverrides,
  signedIn = false,
  isAdmin = false,
  categories = [],
  superCategories = [],
  ramadanEnabled = false,
}: HeaderProps) {
  const locale = useLocale();
  const dir = localeDirection(locale);
  const tNav = useTranslations("navigation");
  const tStrip = useTranslations("Navbar.topStrip");
  const tCommon = useTranslations("common");
  const tCats = useTranslations("CategoryNav");
  const label = useMinbarLabel();
  const router = useRouter();
  const pathname = usePathname();

  const [localeOpen, setLocaleOpen] = useState(false);
  /* The desktop pill opens both lists side by side; on a phone the language
     and the currency each have their own labelled button and open only theirs. */
  const [localePanel, setLocalePanel] = useState<"both" | "language" | "currency">("both");
  const [menuOpen, setMenuOpen] = useState(false);
  const hasSupers = superCategories.length > 0;
  /* The "all pages" menu lists categories and programmes when there are any. */
  const hasCats = categories.length > 0 || hasSupers;
  const [currency, setCurrency] = useState("USD");
  const basket = useMinbarCartCount();
  /* Something just went into the basket (`CART_BUMP_EVENT`): the icon jumps
     and a "+1" rises. Toggled off and on again so a quick second add replays. */
  const [cartBump, setCartBump] = useState(false);
  useEffect(() => {
    let timer = 0;
    let frame = 0;
    const onBump = () => {
      setCartBump(false);
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        setCartBump(true);
        timer = window.setTimeout(() => setCartBump(false), 1300);
      });
    };
    window.addEventListener(CART_BUMP_EVENT, onBump);
    return () => {
      window.removeEventListener(CART_BUMP_EVENT, onBump);
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  const headRef = useRef<HTMLElement>(null);
  const spacerRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const href = useCallback(
    (route: MinbarRoute, key?: string) =>
      (key && linkOverrides?.[key]) || miaPath(route, locale),
    [linkOverrides, locale]
  );

  /* Reserve exactly the header's own height below it. Writing the value rounds
     it (108.18 → 109), so it never equals the measurement that produced it; a
     naive observer re-fires on every delivery and the browser logs
     "ResizeObserver loop completed with undelivered notifications". Hence the
     guard, and the write inside requestAnimationFrame. */
  useEffect(() => {
    const head = headRef.current;
    const spacer = spacerRef.current;
    if (!head || !spacer) return;

    const owner = head.ownerDocument, view = owner.defaultView || window;
    let applied = -1;
    const sync = () => {
      const next = Math.ceil(head.getBoundingClientRect().height);
      if (Math.abs(next - applied) < 0.5) return;
      applied = next;
      view.requestAnimationFrame(() => {
        spacer.style.height = `${next}px`;
        // The phone menu drawer opens right under the header, whatever its height.
        owner.documentElement.style.setProperty("--mia-head-h", `${next}px`);
      });
    };
    // A ResizeObserver delivers its first entry on `observe()`, after the
    // browser's own layout pass. Measuring synchronously here as well forced a
    // layout in the middle of hydration (PageSpeed: ~200 ms forced reflow).
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    if (observer) observer.observe(head);
    else sync();
    view.addEventListener("resize", sync);
    return () => {
      observer?.disconnect();
      view.removeEventListener("resize", sync);
    };
  }, []);

  /* Currency lives in the same cookie the rest of the app reads, so the picker
     here and `CurrencySelector` elsewhere can never disagree. */
  useEffect(() => {
    const sync = () => {
      const saved = Cookies.get("currency");
      // No cookie means the visitor has not chosen, so the chip shows what the
      // prices show: the language's currency. Otherwise it would read USD
      // beside amounts printed in lira.
      // The chip says what the prices say; it used to read USD beside lira.
      setCurrency(resolveCurrency({ pathname: window.location.pathname, chosen: saved, picked: Boolean(Cookies.get(CURRENCY_CHOICE_COOKIE)) }) || "USD");
    };
    sync();
    window.addEventListener(CURRENCY_COOKIE_UPDATED_EVENT, sync);
    return () => window.removeEventListener(CURRENCY_COOKIE_UPDATED_EVENT, sync);
  }, [pathname]);

  /* A new page closes every panel, including via back/forward. */
  useEffect(() => {
    setMenuOpen(false);
    setLocaleOpen(false);
  }, [pathname]);

  /* On a phone the menu and the language panel are full-height drawers: the
     page behind them must not scroll, and the floating buttons (WhatsApp, the
     concierge, quick donate) step aside  the CSS keys off `data-mia-drawer`. */
  const drawerOpen = menuOpen || localeOpen;
  useEffect(() => {
    if (!drawerOpen || !window.matchMedia("(max-width: 700px)").matches) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    root.setAttribute("data-mia-drawer", "open");
    return () => {
      root.style.overflow = previous;
      root.removeAttribute("data-mia-drawer");
    };
  }, [drawerOpen]);

  /* Close the popovers on outside click and on Escape  both panels are large
     and overlay the page, so there has to be a way out that is not the toggle. */
  useEffect(() => {
    if (!localeOpen && !menuOpen) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (popRef.current && !popRef.current.contains(target)) {
        setLocaleOpen(false);
        setMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setLocaleOpen(false);
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [localeOpen, menuOpen]);

  /* Changing language keeps the visitor on the same page  a hard requirement
     in DEVELOPER_HANDOFF §11, and the reason this swaps the locale segment
     rather than pushing the homepage. */
  const selectLocale = (code: string) => {
    setLocaleOpen(false);
    const rest = pathname.replace(new RegExp(`^/(${SUPPORTED_LOCALES.join("|")})(?=/|$)`), "");
    router.push(`/${code}${rest || ""}`);
  };

  const selectCurrency = (code: string) => {
    Cookies.set("currency", code, { expires: 365 });
    /* Their own choice, which outlasts a language change: without this marker
       the Turkish rule would overwrite it the next time they switched. */
    Cookies.set(CURRENCY_CHOICE_COOKIE, "1", { expires: 365 });
    setCurrency(code);
    setLocaleOpen(false);
    window.dispatchEvent(new CustomEvent(CURRENCY_COOKIE_UPDATED_EVENT, { detail: { code } }));
  };

  const currentLocaleMeta = LOCALES[locale as keyof typeof LOCALES] ?? LOCALES.ar;
  /* Signed-in donors go straight to their account; everyone else lands on
     sign-in and is returned there afterwards. */
  const accountHref = signedIn
    ? profileHref(locale)
    : `/auth/signin?callbackUrl=${encodeURIComponent(profileHref(locale))}`;
  const localeA11yLabel = `${tNav("language")} · ${tNav("currency")}`;

  const rowClass = "mia-row";

  return (
    <>
      <div ref={spacerRef} className="mia-head-spacer" aria-hidden="true" />

      <header ref={headRef} className="mia-head" dir={dir} data-dir={dir}>

        {/* ── Top strip (owner, 2026-11-30): bank accounts, gift, zakat ─────
            A div, not <nav>: the header hides its nav elements on phones. */}
        <div className="mia-topstrip" role="navigation" aria-label={tStrip("aria")}>
          <div className="mia-topstrip__in">
            <Link href={miaPath("bankAccounts", locale)}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 10h18L12 4 3 10Z" /><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" /></svg>
              <span>{tStrip("bank")}</span>
            </Link>
            <Link href={`/${locale}/gift`}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="8" width="18" height="4" rx="1" /><path d="M12 8v13M5 12v9h14v-9M12 8c-1.5-3.5-5.5-3.5-5.5-1 0 1 1 1 5.5 1ZM12 8c1.5-3.5 5.5-3.5 5.5-1 0 1-1 1-5.5 1Z" /></svg>
              <span>{tStrip("gift")}</span>
            </Link>
            <Link href={miaPath("zakat", locale)}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="9" cy="9" r="5" /><path d="M14.5 5.6A5 5 0 1 1 9.6 14.5" /><path d="M9 7v4M7 9h4" /></svg>
              <span>{tStrip("zakat")}</span>
            </Link>
            {/* Owner, 2026-12-11: only while the dashboard has the Ramadan page switched on  a
                visitor must never land on a disabled page from here. */}
            {ramadanEnabled ? (
              <Link href={miaCanonicalPath("ramadanSchedule", locale)}>
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3a7 7 0 1 0 7 10.5A8.5 8.5 0 0 1 12 3Z" /></svg>
                <span>{tStrip("ramadan")}</span>
              </Link>
            ) : null}
          </div>
        </div>

        {/* ── Main row ────────────────────────────────────────────────────── */}
        <div
          className="mia-main-row"
          style={{
            position: "relative",
            zIndex: 1,
            maxWidth: 1240,
            margin: "0 auto",
            padding: "12px 24px",
            display: "flex",
            alignItems: "center",
            gap: 14,
          }}
        >
          <Link href={miaPath("home", locale)} onClick={(e) => { if (/^\/[a-z]{2}\/?$/.test(pathname)) { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); } }} style={{ display: "flex", alignItems: "center", flex: "0 0 auto" }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                padding: "4px 8px",
                borderRadius: 10,
                background: "rgba(255,255,255,.94)",
                boxShadow: "0 0 0 1px rgba(255,255,255,.5)",
              }}
            >
              <img
                src={imageUrl("/minbar/assets/logo-horizontal.png", 156)}
                srcSet={imageSrcSet("/minbar/assets/logo-horizontal.png", [256, 384])}
                sizes="(max-width: 480px) 104px, 156px"
                alt={tCommon("orgOfficialName")}
                width={156}
                height={38}
                style={{ height: 38, width: "auto", maxWidth: 150, objectFit: "contain", display: "block" }}
              />
            </span>
          </Link>

          <nav
            className="mia-rail"
            style={{
              display: "flex",
              gap: 18,
              alignItems: "center",
              flex: "1 1 auto",
              minWidth: 0,
              justifyContent: "flex-end",
              flexWrap: "nowrap",
              overflowX: "auto",
              whiteSpace: "nowrap",
              fontWeight: 700,
              fontSize: 13.5,
            }}
          >
            {/* Every item is a plain link, «المشاريع» included: it goes straight
                to /projects. Categories and programmes are listed in the
                "all pages" menu. */}
            {NAV.map(([route, key]) => (
              <Link
                key={key}
                href={href(route, key)}
                aria-current={active === route ? "page" : undefined}
                style={{
                  padding: "5px 0",
                  color: "#fff",
                  textDecoration: "none",
                  borderBottom: `2px solid ${active === route ? "#D39A27" : "transparent"}`,
                }}
              >
                {label(key)}
              </Link>
            ))}
          </nav>

          <span
            aria-hidden="true"
            style={{
              flex: "0 0 auto",
              width: 1,
              height: 26,
              background: "rgba(255,255,255,.28)",
              marginInline: 4,
            }}
          />

          <HeaderSearch />

          {/* WhatsApp on phones (owner, 2026-11-22): in the header instead of a floating button over the content. */}
          <a
            href={`https://wa.me/${ORG.whatsapp}`}
            target="_blank"
            rel="noopener noreferrer"
            title="WhatsApp"
            aria-label="WhatsApp"
            className="mia-circle mia-wa-head"
            style={{ flex: "0 0 auto", display: "none", placeItems: "center", width: 40, height: 40, borderRadius: "50%", background: "#25D366", color: "#fff" }}
          >
            <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.76 14.03c-.24.68-1.42 1.3-1.96 1.35-.5.05-1.13.07-1.82-.11-.42-.13-.96-.31-1.65-.61-2.9-1.25-4.79-4.17-4.94-4.36-.14-.19-1.18-1.57-1.18-3s.75-2.13 1.02-2.42c.27-.29.58-.36.78-.36h.56c.18 0 .42-.07.66.5.24.58.82 2.01.89 2.16.07.14.12.31.02.5-.1.19-.14.31-.29.48-.14.17-.3.38-.43.51-.14.14-.29.3-.13.59.17.29.74 1.22 1.59 1.98 1.09.97 2.01 1.27 2.3 1.42.29.14.45.12.62-.07.17-.19.72-.84.91-1.13.19-.29.38-.24.64-.14.26.1 1.66.78 1.94.93.29.14.48.21.55.33.07.12.07.69-.17 1.37z" /></svg>
          </a>

          {/* Cart */}
          <Link
            href={miaPath("cart", locale)}
            title={tNav("cart")}
            aria-label={tNav("cart")}
            className={`mia-circle mia-cart${basket > 0 ? " mia-cart--full" : ""}${cartBump ? " mia-cart--bump" : ""}`}
            {...{ [CART_TARGET_ATTR]: "" }}
            style={{
              position: "relative",
              flex: "0 0 auto",
              display: "grid",
              placeItems: "center",
              width: 42,
              height: 42,
              borderRadius: "50%",
              background: "rgba(255,255,255,.1)",
              border: `1px solid ${basket > 0 ? "#D39A27" : "rgba(255,255,255,.32)"}`,
              boxShadow: basket > 0 ? "0 0 0 4px rgba(211,154,39,.28)" : "none",
              transition: "all .18s ease",
            }}
          >
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="#fff"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m4 8 2 11h12l2-11H4Z" />
              <path d="m9 8 3-4 3 4M9 12v3M15 12v3" />
            </svg>
            {cartBump ? (
              <span className="mia-cart-plus" aria-hidden="true">
                +1
              </span>
            ) : null}
            {basket > 0 ? (
              <span
                className="mia-cart-badge"
                style={{
                  position: "absolute",
                  insetInlineStart: -3,
                  top: -3,
                  minWidth: 18,
                  height: 18,
                  padding: "0 4px",
                  borderRadius: 999,
                  background: "#D39A27",
                  color: "#10212B",
                  fontSize: 11,
                  fontWeight: 900,
                  display: "grid",
                  placeItems: "center",
                }}
              >
                {basket}
              </span>
            ) : null}
          </Link>

          {/* Account  signed-in donors go straight to their account, everyone
              else lands on sign-in and is returned here afterwards. */}
          <Link
            href={accountHref}
            title={tNav("account")}
            aria-label={tNav("account")}
            className="mia-circle mia-circle--account mia-desk-only"
            style={{
              position: "relative",
              flex: "0 0 auto",
              display: "grid",
              placeItems: "center",
              width: 42,
              height: 42,
              borderRadius: "50%",
              border: "1px solid #D39A27",
              background: "rgba(255,255,255,.1)",
              boxShadow: "0 0 0 3px rgba(211,154,39,.22)",
              transition: "box-shadow .25s ease, transform .18s cubic-bezier(.22,.61,.36,1)",
            }}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="8.5" r="3.6" />
              <path d="M4.5 19.5a7.5 7.5 0 0 1 15 0" />
            </svg>
          </Link>

          {/* Phones only (CSS): dims the page under an open drawer. It sits
              outside `popRef`, so a tap on it closes the drawer. */}
          {drawerOpen ? <div className="mia-pop-backdrop" aria-hidden="true" /> : null}

          <div ref={popRef} style={{ display: "contents" }}>
            {/* Language + currency */}
            <div data-pop="locale" style={{ position: "relative", flex: "0 0 auto" }}>
              <button
                type="button"
                onClick={() => {
                  setLocalePanel("both");
                  setLocaleOpen((v) => !(v && localePanel === "both"));
                  setMenuOpen(false);
                }}
                title={localeA11yLabel}
                aria-label={localeA11yLabel}
                aria-expanded={localeOpen && localePanel === "both"}
                className="mia-locale-btn mia-pill mia-desk-only"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 9,
                  height: 42,
                  paddingInline: "12px 6px",
                  borderRadius: 999,
                  background: "rgba(255,255,255,.1)",
                  border: "1px solid rgba(255,255,255,.32)",
                  color: "#fff",
                  fontFamily: "inherit",
                  fontSize: 13,
                  fontWeight: 800,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  transition: "all .18s ease",
                }}
              >
                <GlobeIcon />
                <span className="mia-locale-label">
                  {currentLocaleMeta.nativeLabel} · {currency}
                </span>
                <span
                  dir="ltr"
                  style={{
                    display: "grid",
                    placeItems: "center",
                    minWidth: 22,
                    height: 22,
                    padding: "0 4px",
                    borderRadius: 999,
                    background: "rgba(255,255,255,.16)",
                    color: "#fff",
                    flex: "0 0 auto",
                    fontSize: 11,
                    fontWeight: 900,
                    unicodeBidi: "isolate",
                    lineHeight: 1,
                  }}
                >
                  {CURRENCY_SYMBOLS[currency] ?? "$"}
                </span>
              </button>

              {/* Phones: the language and the currency as two buttons that say
                  what is chosen ("العربية", "$ USD"), each opening its own list. */}
              <div className="mia-phone-only mia-phone-pills">
                <button
                  type="button"
                  onClick={() => {
                    setLocalePanel("language");
                    setLocaleOpen((v) => !(v && localePanel === "language"));
                    setMenuOpen(false);
                  }}
                  aria-label={`${tNav("language")}: ${currentLocaleMeta.nativeLabel}`}
                  aria-expanded={localeOpen && localePanel === "language"}
                  className="mia-phone-pill"
                >
                  <GlobeIcon size={15} />
                  <span className="mia-phone-pill__value" dir="ltr" title={currentLocaleMeta.nativeLabel}>{locale.toUpperCase()}</span>
                  <ChevronIcon />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLocalePanel("currency");
                    setLocaleOpen((v) => !(v && localePanel === "currency"));
                    setMenuOpen(false);
                  }}
                  aria-label={`${tNav("currency")}: ${currency}`}
                  aria-expanded={localeOpen && localePanel === "currency"}
                  className="mia-phone-pill"
                >
                  <span className="mia-phone-pill__value" dir="ltr">
                    <b>{CURRENCY_SYMBOLS[currency] ?? "$"}</b> {currency}
                  </span>
                  <ChevronIcon />
                </button>
              </div>

              {localeOpen ? (
                <div className="mia-pop mia-pop--locale" data-panel={localePanel}>
                  {localePanel !== "currency" ? (
                  <div
                    style={{
                      padding: 16,
                      borderInlineEnd: localePanel === "both" ? "1px solid rgba(16,33,43,.1)" : 0,
                      minWidth: 0,
                      display: "grid",
                      gap: 10,
                      alignContent: "start",
                    }}
                  >
                    <span style={popTitleStyle}>
                      <GlobeIcon stroke="#D39A27" size={14} />
                      {tNav("language")}
                    </span>
                    <div style={popListStyle}>
                      {SUPPORTED_LOCALES.map((code) => {
                        const meta = LOCALES[code];
                        const on = code === locale;
                        return (
                          <button
                            key={code}
                            type="button"
                            onClick={() => selectLocale(code)}
                            data-pick={on ? "1" : undefined}
                            className={rowClass}
                          >
                            {/* Green dot = page bodies translated, per
                                LOCALIZATION_STATUS.md. All 19 completed the
                                Core Website Localization Pass. */}
                            <span
                              aria-hidden="true"
                              style={{ width: 6, height: 6, borderRadius: "50%", flex: "0 0 auto", background: "#1F7A4D" }}
                            />
                            <span dir={meta.direction} style={{ minWidth: 0, whiteSpace: "nowrap", flex: "1 1 auto" }}>
                              {meta.nativeLabel}
                            </span>
                            {on ? <CheckIcon /> : null}
                            <span dir="ltr" style={{ color: "#D39A27", fontSize: 10, fontWeight: 900, unicodeBidi: "isolate" }}>
                              {code}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  ) : null}

                  {localePanel !== "language" ? (
                  <div style={{ padding: 16, minWidth: 0, display: "grid", gap: 10, alignContent: "start" }}>
                    <span style={popTitleStyle}>
                      <CurrencyIcon />
                      {tNav("currency")}
                    </span>
                    <div style={popListStyle}>
                      {SUPPORTED_CURRENCY_OPTIONS.map((c) => {
                        const on = c.code === currency;
                        return (
                          <button
                            key={c.code}
                            type="button"
                            onClick={() => selectCurrency(c.code)}
                            data-pick={on ? "1" : undefined}
                            className={rowClass}
                          >
                            <span
                              dir="ltr"
                              style={{ unicodeBidi: "isolate", color: "#D39A27", fontWeight: 900, width: 24, flex: "0 0 24px", fontSize: 13 }}
                            >
                              {c.symbol}
                            </span>
                            <span dir="ltr" style={{ unicodeBidi: "isolate", fontWeight: 800, fontSize: 12.5, flex: "1 1 auto" }}>
                              {c.code}
                            </span>
                            {on ? <CheckIcon /> : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* All pages */}
            <div data-pop="menu" style={{ position: "relative", flex: "0 0 auto" }}>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen((v) => !v);
                  setLocaleOpen(false);
                }}
                title={tNav("menu")}
                aria-label={tNav("menu")}
                aria-expanded={menuOpen}
                className="mia-circle mia-menu-btn"
                style={{
                  display: "grid",
                  placeItems: "center",
                  width: 42,
                  height: 42,
                  borderRadius: "50%",
                  border: "1px solid rgba(255,255,255,.32)",
                  background: "rgba(255,255,255,.1)",
                  cursor: "pointer",
                  transition: "all .18s ease",
                }}
              >
                <svg className="mia-phone-only" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  {menuOpen ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
                </svg>
                <svg className="mia-desk-only" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3.5" y="3.5" width="7" height="7" rx="1.4" />
                  <rect x="13.5" y="3.5" width="7" height="7" rx="1.4" />
                  <rect x="3.5" y="13.5" width="7" height="7" rx="1.4" />
                  <rect x="13.5" y="13.5" width="7" height="7" rx="1.4" />
                </svg>
              </button>

              {menuOpen ? (
                <div className="mia-pop mia-pop--menu">
                  {/* Phones: the header row keeps only the cart, language and
                      currency, so search and the account live here. */}
                  <div className="mia-phone-only mia-menu-phone-tools">
                    <HeaderSearch variant="inline" onNavigate={() => setMenuOpen(false)} />
                    <Link href={accountHref} onClick={() => setMenuOpen(false)} className="mia-menu-account">
                      <span className="mia-menu-account__icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                          <circle cx="12" cy="8.5" r="3.6" />
                          <path d="M4.5 19.5a7.5 7.5 0 0 1 15 0" />
                        </svg>
                      </span>
                      <span>{tNav("account")}</span>
                    </Link>
                  </div>
                  <Link
                    href={miaPath("home", locale)}
                    onClick={() => setMenuOpen(false)}
                    style={{
                      gridColumn: "1 / -1",
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "12px 14px",
                      borderRadius: 12,
                      background: dir === "rtl"
                        ? "linear-gradient(to left, #B8422F, #7C2318)"
                        : "linear-gradient(to right, #B8422F, #7C2318)",
                      color: "#fff",
                      fontSize: 14.5,
                      fontWeight: 900,
                      textDecoration: "none",
                    }}
                  >
                    <span style={{ width: 6, height: 6, background: "#D39A27", transform: "rotate(45deg)" }} />
                    {tNav("home")}
                  </Link>

                  {/* Administrators only. Use next/link directly so this path
                      stays outside the localized route tree. */}
                  {isAdmin ? (
                    <Link
                      href="/dashboard"
                      onClick={() => setMenuOpen(false)}
                      style={{
                        gridColumn: "1 / -1",
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "11px 14px",
                        borderRadius: 12,
                        background: "#10212B",
                        border: "1px solid rgba(211,154,39,.45)",
                        color: "#fff",
                        fontSize: 14,
                        fontWeight: 900,
                        textDecoration: "none",
                      }}
                    >
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#D39A27" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
                        <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
                        <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
                        <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
                      </svg>
                      {tNav("dashboard")}
                    </Link>
                  ) : null}

                  {/* Below 1180px the nav, and with it the categories dropdown,
                      is hidden; this is where those widths reach them. */}
                  {hasCats ? (
                    <div style={{ gridColumn: "1 / -1", display: "grid", gap: 6, minWidth: 0 }}>
                      <span
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          padding: "0 4px 6px",
                          borderBottom: "1px solid rgba(16,33,43,.1)",
                          fontSize: 11,
                          fontWeight: 900,
                          color: "#8a5d16",
                          letterSpacing: ".06em",
                        }}
                      >
                        {tCats("title")}
                      </span>
                      <div className="mia-menu-cats">
                        {superCategories.map((s) => (
                          <Link key={s.id} href={s.href} onClick={() => setMenuOpen(false)} className="mia-menu-link mia-menu-cat" style={{ fontWeight: 900 }}>
                            <CategoryThumb image={s.image} size={26} contain />
                            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.name}</span>
                          </Link>
                        ))}
                        {categories.map((c) => (
                          <Link key={c.id} href={c.href} onClick={() => setMenuOpen(false)} className="mia-menu-link mia-menu-cat">
                            <CategoryThumb image={c.image} size={26} />
                            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {MENU_GROUPS.map((group) => (
                    <div key={group.titleKey} style={{ display: "grid", gap: 4, alignContent: "start", minWidth: 0 }}>
                      <span
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          padding: "0 4px 6px",
                          borderBottom: "1px solid rgba(16,33,43,.1)",
                          fontSize: 11,
                          fontWeight: 900,
                          color: "#8a5d16",
                          letterSpacing: ".06em",
                        }}
                      >
                        {tNav(group.titleKey)}
                      </span>
                      {group.items.map(([route, key]) => (
                        <Link
                          key={key}
                          href={href(route, key)}
                          onClick={() => setMenuOpen(false)}
                          className="mia-menu-link"
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 9,
                            padding: "8px 10px",
                            borderRadius: 9,
                            fontSize: 13.5,
                            fontWeight: 700,
                            color: "#10212B",
                            textDecoration: "none",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          <span style={{ flex: "0 0 auto", width: 4, height: 4, background: "#D39A27", transform: "rotate(45deg)" }} />
                          {label(key)}
                        </Link>
                      ))}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>
    </>
  );
}

const popTitleStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 7,
  fontSize: 11,
  fontWeight: 900,
  color: "#52616B",
  letterSpacing: ".06em",
};

const popListStyle: React.CSSProperties = {
  display: "grid",
  gap: 2,
  maxHeight: 300,
  overflowY: "auto",
  paddingInlineEnd: 4,
};

function GlobeIcon({ stroke = "#fff", size = 17 }: { stroke?: string; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke={stroke}
      strokeWidth="1.8"
      aria-hidden="true"
      style={{ opacity: 0.9, flex: "0 0 auto" }}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.7 2.5 15 0 18M12 3c-2.5 2.7-2.5 15 0 18" />
    </svg>
  );
}

/**
 * A category's picture as a small rounded tile, or the gold diamond when the
 * category has none. The header ships on every page, so this deliberately does
 * not pull in `CategoryIcon` and its icon set.
 */
function CategoryThumb({ image, size, contain = false }: { image: string; size: number; contain?: boolean }) {
  return (
    <span
      aria-hidden="true"
      style={{
        flex: `0 0 ${size}px`,
        width: size,
        height: size,
        borderRadius: Math.round(size / 4),
        overflow: "hidden",
        display: "grid",
        placeItems: "center",
        background: "linear-gradient(135deg, #10212B, #1d3a4a)",
        boxShadow: "inset 0 0 0 1px rgba(211,154,39,.35)",
      }}
    >
      {image ? (
        <img src={image} alt="" loading="lazy" decoding="async" style={{ width: "100%", height: "100%", objectFit: contain ? "contain" : "cover", display: "block" }} />
      ) : (
        <span style={{ width: size / 4, height: size / 4, background: "#D39A27", transform: "rotate(45deg)" }} />
      )}
    </span>
  );
}

function CurrencyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#D39A27" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 1.8-2.5 2.2-2.5 4M12 16.5h.01" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: "0 0 auto", opacity: 0.8 }}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#A93428" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}
