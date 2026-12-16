/**
 * Route map for the Minbar Al-Aqsa site.
 *
 * The handoff pages link to each other by filename (`المشاريع.dc.html`), which
 * has no meaning once the design is running on a router. Every one of those
 * links resolves through this map instead, so a slug change is a single edit
 * rather than a sweep across 55 pages  the same "one dictionary + overrides"
 * rule `Header.dc.html` states for `linkOverrides`.
 *
 * Every page lives at `/{locale}/{slug}` with ONE slug for every locale 
 * `/en/checkout`, `/ar/checkout`, `/tr/checkout`. The site once gave Arabic
 * its own spellings (`/ar/بيانات-الدفع`); that made a URL mean something in
 * one locale and nothing in the next, so switching language on such a page
 * landed on a 404, and the hreflang links pointed at URLs that did not exist.
 * One slug per page keeps every locale's URL for a page derivable from any
 * other's, which is what the language switch and hreflang both rely on. The
 * old Arabic spellings live on in `LEGACY_SLUGS` and 301 to the canonical URL,
 * so nothing already indexed or shared goes dark.
 */

import type { SupportedLocale } from "../locales";

/** Every routable page in the handoff. Keys mirror the i18n navigation keys. */
export type MinbarRoute =
  | "home"
  | "projects"
  | "projectDetail"
  | "zakat"
  | "zakatCalculator"
  | "waqf"
  | "recurring"
  | "ramadanSchedule"
  | "aqsa"
  | "jerusalem"
  | "reports"
  | "reportDetail"
  | "blog"
  | "article"
  | "news"
  | "programs"
  | "achievementVideos"
  | "endorsementVideos"
  | "publications"
  | "courses"
  | "zenkiCourse"
  | "about"
  | "contact"
  | "volunteer"
  | "partner"
  | "bankAccounts"
  | "cart"
  | "checkout"
  | "account"
  | "donationSuccess"
  | "paymentFailed"
  | "paymentCancelled"
  | "paymentProcessing"
  | "paymentPending"
  | "receipt"
  | "waqfCertificate"
  | "thanksCertificate"
  | "restorationProject"
  | "ibadanProject"
  | "terms"
  | "privacy"
  | "donationPolicy"
  | "cookies"
  | "accessibility"
  | "maintenance";

/** Canonical slug per page, relative to `/{locale}`. */
export const SLUGS: Record<MinbarRoute, string> = {
  home: "",
  projects: "bagislar",
  projectDetail: "bagislar",
  zakat: "pay-zakat-to-palestine",
  zakatCalculator: "zakat-calculator",
  waqf: "msharya-alqds-alwqfy",
  recurring: "recurring-donation",
  /* 2026-12: the recurring-donation-plan wizard that used to live at the bare
     "ramadan" slug. That slug now belongs to the new PDF-matching landing
     page (see ARCHITECTURE note below); the wizard keeps running here under
     its own name, matching what the nav label already calls it
     ("جدولة رمضان" / "Ramadan Giving" / "Ramazan Planı", unchanged). */
  ramadanSchedule: "ramadan-schedule",
  aqsa: "al-aqsa-mosque",
  jerusalem: "al-quds-and-the-old-city",
  reports: "achievements-and-reports",
  reportDetail: "achievements-and-reports",
  blog: "blog",
  article: "blog",
  news: "news",
  programs: "video-programmes",
  achievementVideos: "achievements-in-video",
  endorsementVideos: "endorsements-in-video",
  publications: "publications",
  courses: "courses",
  zenkiCourse: "courses/nur-ad-din-zengi",
  about: "about-us",
  contact: "contact-us",
  volunteer: "volunteer",
  partner: "become-a-partner",
  bankAccounts: "bank-accounts",
  cart: "cart",
  checkout: "checkout",
  account: "account",
  /* The payment gateways redirect straight to `/{locale}/success/{donationId}`
     (`app/api/payfor/3dpay/ok`, `app/api/albaraka/3d/callback`), so the success
     page lives at that path rather than at the handoff's own slug. Renaming it
     would break every in-flight payment the moment it shipped. */
  donationSuccess: "success",
  paymentFailed: "payment-failed",
  paymentCancelled: "payment-cancelled",
  paymentProcessing: "payment-processing",
  paymentPending: "payment-pending",
  receipt: "receipt",
  waqfCertificate: "certificates/waqf",
  thanksCertificate: "certificates/thanks",
  restorationProject: "bagislar/al-quds-home-restoration",
  ibadanProject: "bagislar/ibadan-lana",
  terms: "terms",
  privacy: "privacy",
  donationPolicy: "donation-policy",
  cookies: "cookie-policy",
  accessibility: "accessibility",
  maintenance: "maintenance",
};

/**
 * Slugs a page USED to have, per the locale that had them. Nothing links to
 * them any more; the middleware 301s a request for one  under ANY locale
 * prefix, because the language switch swaps only the prefix  to the page's
 * canonical slug. Keep an entry for as long as its URL might still be indexed
 * or in someone's hands; removing one turns that URL into a 404.
 */
export const LEGACY_SLUGS: Partial<Record<SupportedLocale, Partial<Record<MinbarRoute, string>>>> = {
  ar: {
    projects: "المشاريع",
    projectDetail: "المشاريع",
    zakat: "الزكاة",
    zakatCalculator: "حاسبة-الزكاة",
    waqf: "الأوقاف",
    recurring: "التبرع-الدوري",
    aqsa: "المسجد-الأقصى",
    jerusalem: "القدس-والبلدة-القديمة",
    reports: "إنجازات-وتقارير-المؤسسة",
    reportDetail: "إنجازات-وتقارير-المؤسسة",
    blog: "المدونة",
    article: "المدونة",
    news: "الأخبار",
    programs: "برامجنا-المصورة",
    achievementVideos: "إنجازاتنا-بالفيديو",
    endorsementVideos: "تزكياتنا-بالفيديو",
    publications: "كتيبات-المؤسسة",
    courses: "دوراتنا",
    zenkiCourse: "دوراتنا/دورة-نور-الدين-زنكي",
    about: "من-نحن",
    contact: "تواصل-معنا",
    volunteer: "تطوع-معنا",
    partner: "كن-شريكا",
    bankAccounts: "الحسابات-البنكية",
    cart: "السلة",
    checkout: "بيانات-الدفع",
    account: "حساب-المتبرع",
  },
  /* Until October 2026 every locale used these English slugs. The redirect
     is locale-independent, so listing them once covers /ar/projects,
     /fr/zakat and the rest. */
  en: {
    projects: "projects",
    projectDetail: "projects",
    zakat: "zakat",
    waqf: "waqf",
  },
};

/**
 * Current (not retired) per-locale spellings that 301 to a route's canonical
 * slug, same mechanism as `LEGACY_SLUGS` just not a thing from the past.
 *
 * Every other route keeps the single-slug-per-locale rule this file opens
 * with  that rule exists because an Arabic-only spelling used to be the
 * ONLY way to reach a page, so switching language on it 404'd. Here the
 * canonical slug (`SLUGS.ramadanSchedule`) still works in every locale; these
 * are additional, locale-native spellings people are given (nav label, the
 * homepage banner) that redirect to it, exactly like `buildLocalizedAlternates`
 * already does for per-locale entity slugs elsewhere in this codebase. Pages
 * are linked using these via `slugFor`, so a visitor normally never bounces
 * through the redirect at all; it only catches a request for the plain,
 * un-localized URL.
 */
export const LOCALIZED_SLUGS: Partial<Record<SupportedLocale, Partial<Record<MinbarRoute, string>>>> = {
  // Slugs transliterate each locale's own nav label (`Navbar.topStrip.ramadan`), not a fresh
  // translation, so the URL matches the word a visitor already clicked.
  ar: { ramadanSchedule: "jadwalat-ramadan" }, // "جدولة رمضان"
  da: { ramadanSchedule: "ramadan-plan" }, // "Ramadan-plan"
  de: { ramadanSchedule: "ramadan-plan" }, // "Ramadan-Plan"
  es: { ramadanSchedule: "plan-de-ramadan" }, // "Plan de Ramadán"
  fr: { ramadanSchedule: "plan-de-ramadan" }, // "Plan de Ramadan"
  hi: { ramadanSchedule: "ramzan-yojana" }, // "रमज़ान योजना"
  id: { ramadanSchedule: "jadwal-ramadan" }, // "Jadwal Ramadan"
  it: { ramadanSchedule: "piano-ramadan" }, // "Piano per il Ramadan"
  ja: { ramadanSchedule: "ramadan-no-yotei" }, // "ラマダーンの予定"
  ms: { ramadanSchedule: "jadual-ramadan" }, // "Jadual Ramadan"
  nl: { ramadanSchedule: "ramadan-schema" }, // "Ramadan-schema"
  no: { ramadanSchedule: "ramadan-plan" }, // "Ramadan-plan"
  pt: { ramadanSchedule: "plano-de-ramadao" }, // "Plano de Ramadã"
  sq: { ramadanSchedule: "plani-i-ramazanit" }, // "Plani i Ramazanit"
  sv: { ramadanSchedule: "ramadan-plan" }, // "Ramadan-plan"
  tr: { ramadanSchedule: "ramazan-plani" }, // "Ramazan Planı"
  ur: { ramadanSchedule: "ramzan-schedule" }, // "رمضان شیڈول"
  zh: { ramadanSchedule: "zhaiyue-jihua" }, // "斋月计划"
};

/**
 * Pages that must never be indexed (`PRODUCTION_SEO_CONTRACT.md` § Indexing
 * rules): the donor's own account, the cart, and every payment / receipt /
 * certificate surface, all of which are per-donor and often reachable by id.
 */
export const NOINDEX_ROUTES: ReadonlySet<MinbarRoute> = new Set<MinbarRoute>([
  "account",
  "cart",
  "checkout",
  "donationSuccess",
  "paymentFailed",
  "paymentCancelled",
  "paymentProcessing",
  "paymentPending",
  "receipt",
  "waqfCertificate",
  "thanksCertificate",
  "maintenance",
]);

/**
 * Pages that carry the floating quick-donation pill (`QuickDonate`).
 *
 * A central allowlist, not a growing blacklist (`DEPLOYED_VS_DESIGN_AUDIT.md`
 * § P2.1). The approved design gives the homepage its own quick-donation card
 * and removes the pill from the pages that already hold a donation module 
 * projects, zakat, waqf, recurring  and from the blog; the transactional
 * surfaces (cart, checkout, payment states, documents, account) never had it.
 * What is left is the reading pages, where a visitor moved to give has no
 * donation control in reach.
 */
export const QUICK_DONATE_ROUTES: ReadonlySet<MinbarRoute> = new Set<MinbarRoute>([
  "aqsa",
  "jerusalem",
  "reports",
  "reportDetail",
  "news",
  "programs",
  "achievementVideos",
  "endorsementVideos",
  "publications",
  "courses",
  "zenkiCourse",
  "about",
  "contact",
  "volunteer",
  "partner",
]);

/**
 * The page a pathname belongs to, or `null` for one outside the map (a
 * dashboard or API path, a category page, a 404). The longest matching slug
 * wins, so `/bagislar/x` is `projectDetail` and `/bagislar` is `projects`.
 * Locale slugs are tried for the pathname's own locale before the canonical
 * ones  a locale may give a page its own slug (`slugFor`).
 */
export function routeForPathname(pathname: string): MinbarRoute | null {
  const match = /^\/([a-z]{2})(?:\/(.*))?$/.exec(pathname.replace(/\/+$/, "") || "/");
  if (!match) return null;
  const locale = match[1];
  const rest = match[2] ?? "";
  if (rest === "") return "home";

  /* A list page and its detail page share a slug; the child segment decides. */
  const DETAIL_OF: Partial<Record<MinbarRoute, MinbarRoute>> = { projects: "projectDetail", blog: "article", reports: "reportDetail" };
  const DETAIL_ROUTES = new Set<MinbarRoute>(Object.values(DETAIL_OF) as MinbarRoute[]);

  let best: { route: MinbarRoute; length: number } | null = null;
  for (const route of Object.keys(SLUGS) as MinbarRoute[]) {
    if (DETAIL_ROUTES.has(route)) continue;
    for (const slug of new Set([SLUGS[route], slugFor(route, locale)])) {
      if (!slug) continue;
      const exact = rest === slug;
      const child = rest.startsWith(`${slug}/`);
      if (!exact && !child) continue;
      const resolved = child && DETAIL_OF[route] ? DETAIL_OF[route]! : route;
      if (!best || slug.length > best.length) best = { route: resolved, length: slug.length };
    }
  }
  return best?.route ?? null;
}

/**
 * Slug for a page in a given locale  the canonical one, unless `LOCALIZED_SLUGS`
 * gives this locale its own native spelling for this route (see that map's
 * comment: the canonical slug still works everywhere, this just makes the
 * visible URL match what the visitor clicked).
 */
export function slugFor(route: MinbarRoute, locale: string): string {
  return LOCALIZED_SLUGS[locale as SupportedLocale]?.[route] ?? SLUGS[route];
}

/**
 * Absolute in-app path for a page.
 *
 * @param extra Extra path segments appended after the page slug  a project or
 *              article slug for the detail routes.
 */
/**
 * Same as `miaPath` but always uses the canonical (SLUGS) spelling. Use for internal links to routes whose
 * localized slug is only a 301 alias (e.g. ramadanSchedule): linking to the alias costs a 301 + an RSC 307
 * on every click/prefetch, while the canonical URL is served directly.
 */
export function miaCanonicalPath(route: MinbarRoute, locale: string, ...extra: string[]): string {
  const parts = [locale, SLUGS[route], ...extra].filter((part) => part !== "" && part != null);
  return `/${parts.join("/")}`;
}
export function miaPath(route: MinbarRoute, locale: string, ...extra: string[]): string {
  const slug = slugFor(route, locale);
  const parts = [locale, slug, ...extra].filter((part) => part !== "" && part != null);
  return `/${parts.join("/")}`;
}
