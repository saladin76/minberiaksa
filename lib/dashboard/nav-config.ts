import type { DashboardPermissionKey } from "./permissions";
import type { NavIconName } from "./nav-icons";
import { dt } from "./i18n";

export type DashboardNavItem = {
  key: DashboardPermissionKey;
  anyPermissions?: DashboardPermissionKey[];
  title: string;
  href: string;
  /** Rendered in the sidebar and the command palette. */
  icon: NavIconName;
  /** Extra search terms for the command palette  English slugs, synonyms, provider names. */
  keywords?: string[];
  /**
   * Opts this item into a live count pill in the sidebar.
   *
   * A slug, not a number: this module is plain serialisable data that server components import,
   * so it must not reach for a session, a database or a fetch. `DashboardLayoutClient` maps the
   * slug to a poller and hands the resolved numbers back down.
   */
  badge?: DashboardNavBadgeKey;
  /** Page is intentionally restricted to ADMIN even if staff hold related integration grants. */
  adminOnly?: boolean;
};

/** Counters the sidebar knows how to fetch. */
export type DashboardNavBadgeKey = "inboxUnread" | "transferReceiptsPending" | "subscriptionRequestsOpen";

export type DashboardNavGroup = { group: string; items: DashboardNavItem[] };

// Sidebar Information Architecture  practical, permission-gated sections in a fixed order.
// Integration setup and supporting donation tools live under Administration.
//
// Every item carries its OWN icon. Icons used to be looked up by `key` (the permission key)
// in DashboardLayoutClient, which meant the six "التواصل" items and the five operations items
// all shared one permission key and therefore rendered the identical MessageSquare glyph 
// the icon column conveyed nothing. Per-item icons fix that.
//
// Titles are also unique across the whole sidebar now. "نظرة عامة" and "السجلات المتقدمة"
// each appeared twice in different groups, and "الحملات" meant message campaigns here but
// fundraising projects two groups up; with a command palette searching these labels,
// ambiguous titles become unusable.
export const DASHBOARD_NAV_GROUPS: DashboardNavGroup[] = [
  {
    get group() { return dt("الرئيسية"); },
    items: [
      { key: "revenue", get title() { return dt("اللوحة الرئيسية"); }, href: "/dashboard", icon: "layoutDashboard", keywords: ["home", "overview", "الرئيسية"] },
      { key: "monthly", get title() { return dt("التبرعات المتكررة"); }, href: "/dashboard/monthly", icon: "repeat", keywords: ["monthly", "recurring", "daily", "weekly", "subscriptions", "اشتراكات", "شهري", "يومي", "جمعة"] },
      { key: "monthly", get title() { return dt("طلبات إدارة التبرع"); }, href: "/dashboard/subscription-requests", icon: "listChecks", keywords: ["requests", "subscription", "طلبات", "إلغاء", "إيقاف", "تعديل"], badge: "subscriptionRequestsOpen" },
      { key: "bankTransfers", get title() { return dt("التحويلات البنكية"); }, href: "/dashboard/bank-transfers", icon: "landmark", keywords: ["bank", "transfers", "حوالات", "statement", "كشف"] },
      // Receipts donors upload after choosing bank transfer at checkout, waiting on a finance
      // decision. A different queue from the statement importer above: that one starts from the
      // bank's file, this one from the donor's photo. Same permission  both are the finance desk.
      { key: "bankTransfers", get title() { return dt("إيصالات التحويل"); }, href: "/dashboard/transfer-receipts", icon: "receipt", keywords: ["receipts", "transfer", "إيصال", "إيصالات", "تحويل", "مراجعة", "review", "pending"], badge: "transferReceiptsPending" },
      { key: "donors", get title() { return dt("المتبرعون"); }, href: "/dashboard/users/donors", icon: "users", keywords: ["donors", "users", "متبرعين"] },
    ],
  },
  {
    // Ramadan scheduling (2026-11-24): donors schedule Ramadan gifts ahead; the schedules and
    // charge calendar join this section in phase 3.
    get group() { return dt("جدولة رمضان"); },
    items: [
      { key: "monthly", get title() { return dt("إعدادات جدولة رمضان"); }, href: "/dashboard/ramadan/settings", icon: "sparkles", keywords: ["ramadan", "schedule", "رمضان", "جدولة", "صدقات"] },
      // The new public "رمضان" landing page (2026-12): hero, الأبواب الثلاثون, حاسبتا الزكاة  a
      // different page from the wizard above, with its own settings document and dashboard screen.
      { key: "monthly", get title() { return dt("إعدادات صفحة رمضان"); }, href: "/dashboard/ramadan-landing/settings", icon: "sparkles", keywords: ["ramadan", "landing", "رمضان", "صفحة رمضان", "الأبواب"] },
      { key: "monthly", get title() { return dt("إعدادات صفحة الإهداء"); }, href: "/dashboard/gift/settings", icon: "sparkles", keywords: ["gift", "gifts", "إهداء", "هدية", "الإهداء"] },
    ],
  },
  {
    get group() { return dt("المشاريع والتصنيفات"); },
    items: [
      { key: "campaigns", get title() { return dt("المشاريع"); }, href: "/dashboard/campaigns", icon: "heart", keywords: ["projects", "campaigns", "مشاريع"] },
      { key: "categories", get title() { return dt("التصنيفات"); }, href: "/dashboard/categories", icon: "globe", keywords: ["categories", "countries", "تصنيفات"] },
      { key: "siteContent", get title() { return dt("المشاريع الكبرى"); }, href: "/dashboard/super-categories", icon: "layers", keywords: ["super", "category", "programme", "landing", "أقسام", "برنامج", "عبادا لنا"] },
    ],
  },
  {
    get group() { return dt("المحتوى التحريري"); },
    items: [
      { key: "blog", get title() { return dt("المدونة"); }, href: "/dashboard/blog", icon: "penLine", keywords: ["blog", "posts", "مقالات"] },
      { key: "siteContent", get title() { return dt("شريط القصص"); }, href: "/dashboard/stories", icon: "images", keywords: ["stories", "قصص", "rail", "highlights"] },
      { key: "siteContent", get title() { return dt("الفيديوهات"); }, href: "/dashboard/videos", icon: "video", keywords: ["videos", "فيديو", "achievements", "endorsements", "إنجازات", "تزكيات"] },
      { key: "siteContent", get title() { return dt("برامجنا المصورة"); }, href: "/dashboard/playlists", icon: "listVideo", keywords: ["playlists", "programs", "series", "برامج", "سلاسل", "youtube"] },
      { key: "siteContent", get title() { return dt("دوراتنا"); }, href: "/dashboard/courses", icon: "graduationCap", keywords: ["courses", "دورات", "training"] },
      { key: "siteContent", get title() { return dt("التقارير"); }, href: "/dashboard/reports", icon: "fileText", keywords: ["reports", "تقارير", "pdf", "annual"] },
      { key: "siteContent", get title() { return dt("الكتيبات"); }, href: "/dashboard/booklets", icon: "bookOpen", keywords: ["booklets", "كتيبات", "pdf", "library"] },
      { key: "siteContent", get title() { return dt("الأسئلة الشائعة"); }, href: "/dashboard/faqs", icon: "helpCircle", keywords: ["faq", "أسئلة", "questions", "help"] },
    ],
  },
  {
    get group() { return dt("الصفحة الرئيسية"); },
    items: [
      { key: "siteContent", get title() { return dt("ترتيب الصفحة الرئيسية"); }, href: "/dashboard/homepage-layout", icon: "layoutTemplate", keywords: ["homepage", "home", "layout", "order", "sections", "arrange", "الرئيسية", "ترتيب", "أقسام", "فعاليات", "تزكيات", "أولوية", "priority"] },
      { key: "slides", get title() { return dt("الشرائح"); }, href: "/dashboard/slides", icon: "images", keywords: ["slides", "slider", "hero"] },
      { key: "siteContent", get title() { return dt("البانرات"); }, href: "/dashboard/urgent-banners", icon: "alertTriangle", keywords: ["urgent", "banner", "banners", "emergency", "طوارئ", "بانر", "بانرات", "عاجل", "شد الرحال", "placement"] },
      { key: "ticker", get title() { return dt("شريط التبرعات"); }, href: "/dashboard/ticker", icon: "ticket", keywords: ["ticker", "marquee"] },
    ],
  },
  {
    get group() { return dt("إعدادات المحتوى والتبرعات"); },
    items: [
      { key: "siteContent", anyPermissions: ["siteContent", "blog", "campaigns", "categories"], get title() { return dt("مركز SEO والترجمات"); }, href: "/dashboard/seo-pages", icon: "globe", keywords: ["seo", "editorial", "weekly", "translation", "metadata", "pages", "مقال", "ترجمة", "فهرسة", "بحث"] },
      { key: "campaigns", get title() { return dt("إعدادات السلة"); }, href: "/dashboard/cart-settings", icon: "shoppingCart", keywords: ["cart", "basket", "السلة", "team", "support", "دعم", "الفريق", "upsell", "suggestions", "مقترحات", "amounts", "مبالغ"] },
      { key: "bankAccounts", get title() { return dt("الحسابات البنكية"); }, href: "/dashboard/bank-accounts", icon: "landmark", keywords: ["bank", "accounts", "iban", "swift", "حسابات", "بنك"] },
    ],
  },
  {
    get group() { return dt("التواصل"); },
    items: [
      // The six "مركز التواصل" entries that lived here pointed into /dashboard/operations, which
      // has been removed along with the whole التشغيل section. What remains below is the part of
      // التواصل that is not operations: the template/trigger editor and the send log.
      // Previously unreachable (no nav entry, no inbound link) despite being fully built with
      // working APIs. Titled "القوالب والمحفّزات" rather than "القوالب" to distinguish it
      // from the communication-campaign templates directly above  it is a different page that
      // owns the email/WhatsApp templates AND the message triggers, including the
      // DONATION_LAPSED reminder.
      // Per-channel pages: each answers "what did we send on this channel, and what happened to
      // it afterwards"  the delivery/open/click detail the flat send log cannot show.
      { key: "messages", get title() { return dt("الحملات التسويقية"); }, href: "/dashboard/communication/campaigns", icon: "megaphone", keywords: ["campaigns", "marketing", "حملات", "تسويق", "broadcast", "bulk"] },
      { key: "messages", get title() { return dt("البريد الإلكتروني"); }, href: "/dashboard/communication/email", icon: "mail", keywords: ["email", "بريد", "elastic"] },
      { key: "messages", get title() { return dt("واتساب"); }, href: "/dashboard/communication/whatsapp", icon: "messageCircle", keywords: ["whatsapp", "واتساب", "meta"] },
      // Replies were counted by the sidebar badge long before there was a screen to open.
      { key: "messages", get title() { return dt("الرسائل النصية"); }, href: "/dashboard/communication/sms", icon: "messageSquare", keywords: ["sms", "نصية", "netgsm", "brevo"] },
      { key: "templates", get title() { return dt("القوالب والمحفّزات"); }, href: "/dashboard/templates", icon: "mail", keywords: ["email", "whatsapp", "sms", "templates", "triggers", "قوالب", "محفزات"] },
      // Was the second tab of /dashboard/messages, behind a page that defaults to the outbound
      // log  so visitor mail had no sidebar entry and no command-palette hit. It is inbound
      // human correspondence, not send telemetry, and belongs beside the channels, not inside them.
      { key: "badges", get title() { return dt("تصنيفات المتبرعين"); }, href: "/dashboard/badges", icon: "award", keywords: ["donor categories", "donor lists", "badges", "قوائم المتبرعين"] },
      // The flat outbound send log (/dashboard/messages) is gone. Per-channel delivery detail lives
      // in البريد الإلكتروني / واتساب / الرسائل النصية above.
    ],
  },
  {
    get group() { return dt("التسويق"); },
    items: [
      { key: "platformConnections", get title() { return dt("تحليلات Google Analytics"); }, href: "/dashboard/google-analytics", icon: "barChart", keywords: ["google analytics", "analytics", "ga4", "visitors", "pages", "traffic", "تحليلات", "زوار", "إحصاءات"] },
      // "إدارة Google Search" (مساعد حملات البحث) removed 2026-12-13: never had a
      // connected Google Ads account, so it could not build or launch a
      // campaign  owner's decision to drop the feature rather than finish
      // wiring it. Google Ads *conversion tracking* (the pixel/attribution
      // side, under /dashboard/platform-connections/tracking) is unrelated and
      // untouched.
      // The overview, أداء الحملات and التوصيات pages were removed; what is left is the part of
      // التسويق that owns real, first-party data: our own links and our own tracking.
      { key: "referrals", get title() { return dt("الروابط والإسناد"); }, href: "/dashboard/marketing/attribution", icon: "link", keywords: ["attribution", "referrals", "links", "utm"] },
      { key: "referrals", get title() { return dt("صفحات جمع التبرعات والإحالات"); }, href: "/dashboard/referrals", icon: "heartHandshake", keywords: ["fundraisers", "referral pages", "إحالات", "جمع التبرعات"] },
    ],
  },
  {
    get group() { return dt("الإدارة"); },
    items: [
      { key: "aiConcierge", get title() { return dt("مساعد العطاء الذكي"); }, href: "/dashboard/ai-concierge", icon: "sparkles", keywords: ["ai", "concierge", "assistant", "chat", "مساعد", "العطاء", "ذكاء", "analytics", "conversations", "insights", "settings"] },
      { key: "platformConnections", get title() { return dt("بكسلات التتبع"); }, href: "/dashboard/platform-connections/tracking", icon: "radar", keywords: ["pixels", "meta", "tiktok", "snap"] },
      { key: "platformConnections", get title() { return dt("مزودو التواصل والإرسال"); }, href: "/dashboard/platform-connections/communication", icon: "server", keywords: ["providers", "meta", "elastic email", "brevo", "netgsm", "whatsapp", "sms", "email"] },
      { key: "platformConnectionsAdmin", get title() { return dt("تيليجرام"); }, href: "/dashboard/telegram", icon: "send", keywords: ["telegram", "bot", "notifications"], adminOnly: true },
      { key: "siteContent", get title() { return dt("التبرع السريع"); }, href: "/dashboard/quick-donation", icon: "heartHandshake", keywords: ["quick", "donation", "donate", "amounts", "presets", "سريع", "مبالغ", "مقترحة", "dock"] },
      { key: "siteContent", get title() { return dt("الشهادات"); }, href: "/dashboard/certificates", icon: "award", keywords: ["certificate", "certificates", "receipt", "waqf", "thanks", "شهادة", "شهادات", "إهداء", "إيصال", "وقف", "شكر"] },
      { key: "siteContent", get title() { return dt("معرض لقطات من الميدان"); }, href: "/dashboard/gallery", icon: "images", adminOnly: true, keywords: ["gallery", "photos", "images", "field", "email", "معرض", "صور", "لقطات"] },
      { key: "team", get title() { return dt("الفريق"); }, href: "/dashboard/users/team", icon: "userCog", keywords: ["team", "staff", "permissions", "صلاحيات"] },
      { key: "generalSettings", get title() { return dt("الإعدادات"); }, href: "/dashboard/general/payment-gateways", icon: "settings", keywords: ["settings", "payment", "gateways", "stripe"] },
      { key: "generalSettings", get title() { return dt("تجديدات الخدمات"); }, href: "/dashboard/renewals", icon: "repeat", adminOnly: true, keywords: ["renewal", "subscription", "billing", "expiry", "تجديد", "اشتراك", "دفع"] },
      { key: "generalSettings", get title() { return dt("توجيه المدفوعات"); }, href: "/dashboard/payments/routing", icon: "route", adminOnly: true, keywords: ["routing", "gateway", "payfor", "albaraka", "saudi", "override", "country", "donor", "توجيه", "بوابة", "السعودية", "استثناء", "دولة"] },
      /* "Security" rather than "security and access log": the page stopped being
         mostly a log when the channel switches, the donation guard and the
         blocked donors joined it. The keywords carry the old names so searching
         for the log, or for any of the new parts, still lands here. */
      { key: "logs", get title() { return dt("الأمان"); }, href: "/dashboard/security", icon: "shield", adminOnly: true, keywords: ["security", "ip", "country", "block", "guard", "captcha", "paypal", "recurring", "حظر", "أمان", "سجل الوصول", "حارس", "مفاتيح", "إيقاف التبرعات", "تحويل بنكي"] },
      { key: "logs", get title() { return dt("سجلات النظام"); }, href: "/dashboard/logs", icon: "scrollText", keywords: ["logs", "audit", "system"] },
    ],
  },
];

/**
 * Pages that exist and are permission-guarded but are deliberately not in the
 * sidebar. They are only used as a last-resort landing page, so a staffer
 * whose sole grant is one of these keys lands somewhere real instead of being
 * bounced out of the dashboard. `ads` → the legacy ads analytics page.
 */
export const DASHBOARD_UNLISTED_LANDINGS: { href: string; key: DashboardPermissionKey }[] = [
  { href: "/dashboard/ads", key: "ads" },
];

export const DASHBOARD_NAV_HREFS_ORDERED: string[] = [
  ...DASHBOARD_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href)),
  ...DASHBOARD_UNLISTED_LANDINGS.map((l) => l.href),
];

export function dashboardHrefToPermissionKey(
  href: string,
): DashboardPermissionKey | null {
  for (const g of DASHBOARD_NAV_GROUPS) {
    const found = g.items.find((i) => i.href === href);
    if (found) return found.key;
  }
  return DASHBOARD_UNLISTED_LANDINGS.find((l) => l.href === href)?.key ?? null;
}

export function resolveActiveDashboardHref(pathname: string, hrefs: readonly string[]): string | null {
  return [...hrefs]
    .filter((href) => pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0] ?? null;
}

export const DASHBOARD_PERMISSION_ROWS: {
  key: DashboardPermissionKey;
  group: string;
  title: string;
}[] = [
  { key: "revenue", get group() { return dt("الرئيسية"); }, get title() { return dt("اللوحة الرئيسية"); } },
  { key: "monthly", get group() { return dt("الرئيسية"); }, get title() { return dt("التبرعات المتكررة"); } },
  // One grant for the whole finance desk: the statement importer and the donor-receipt queue.
  { key: "bankTransfers", get group() { return dt("الرئيسية"); }, get title() { return dt("التحويلات البنكية وإيصالات التحويل"); } },
  // Separate from siteContent: these rows are where donors send money (IBAN/SWIFT).
  { key: "bankAccounts", get group() { return dt("الرئيسية"); }, get title() { return dt("الحسابات البنكية (IBAN)  صلاحية مالية حساسة"); } },
  { key: "donors", get group() { return dt("الرئيسية"); }, get title() { return dt("المتبرعون"); } },
  { key: "campaigns", get group() { return dt("محتوى الموقع"); }, get title() { return dt("المشاريع"); } },
  { key: "categories", get group() { return dt("محتوى الموقع"); }, get title() { return dt("التصنيفات"); } },
  { key: "blog", get group() { return dt("محتوى الموقع"); }, get title() { return dt("المدونة"); } },
  // P3-2: these five keys were valid in DASHBOARD_PERMISSION_KEYS and enforced by the API
  // guards, but appeared in NO grant UI  so they could never actually be granted, and a user
  // holding one saw an empty sidebar and got bounced out of the dashboard. Now that their
  // pages are linked in the nav above, they must also be grantable.
  { key: "slides", get group() { return dt("محتوى الموقع"); }, get title() { return dt("الشرائح"); } },
  { key: "ticker", get group() { return dt("محتوى الموقع"); }, get title() { return dt("شريط التبرعات"); } },
  // One key for the whole "محتوى الموقع" group. Was enforced by every /api/* content route and
  // shown in the nav, but absent here  the same P3-2 shape: valid, checked, and ungrantable.
  { key: "siteContent", get group() { return dt("محتوى الموقع"); }, get title() { return dt("محتوى الموقع (قصص، فيديو، تقارير، أسئلة…)"); } },
  // Group was "التشغيل / التواصل"; التشغيل no longer exists, so these two are plain التواصل.
  { key: "templates", get group() { return dt("التواصل"); }, get title() { return dt("القوالب والمحفّزات"); } },
  // The outbound send log page is gone; `messages` now grants the inbox and the per-channel
  // communication pages, which all check the same key.
  { key: "badges", get group() { return dt("التواصل"); }, get title() { return dt("تصنيفات المتبرعين"); } },
  { key: "messages", get group() { return dt("التواصل"); }, get title() { return dt("الرسائل الواردة والتواصل"); } },
  // No sidebar item carries `ads` any more  the marketing overview, performance and
  // recommendations pages were removed. The key stays grantable because the route guard still
  // maps the /dashboard/marketing prefix to it, so revoking it here would silently strand any
  // staffer whose only grant is `ads`.
  { key: "ads", get group() { return dt("التسويق"); }, get title() { return dt("(قديم) صفحة تحليل الإعلانات /dashboard/ads  ليست في القائمة؛ للإسناد والتتبع استخدم الصلاحيتين التاليتين"); } },
  { key: "referrals", get group() { return dt("التسويق"); }, get title() { return dt("إدارة الروابط والإسناد"); } },
  { key: "pixels", get group() { return dt("التسويق"); }, get title() { return dt("عرض التتبع والتحويلات"); } },
  { key: "aiConcierge", get group() { return dt("مساعد العطاء (AI)"); }, get title() { return dt("مساعد العطاء: الأداء والمحادثات والاستنتاجات والإعدادات"); } },
  { key: "platformConnections", get group() { return dt("ربط المنصات والإرسال"); }, get title() { return dt("ربط المنصات والإرسال"); } },
  // Same P3-2 shape as the five above: `/dashboard/archive` is guarded by this key in
  // PATH_RULES and every archive API asks for it, but it was in no grant screen  so the archive
  // was admin-only in practice, and granting the المستندات action below could never take effect
  // because its holder could not reach the archive at all.
  { key: "archive", get group() { return dt("محتوى الموقع"); }, get title() { return dt("إدارة ملفات المحتوى المرفقة"); } },
  { key: "team", get group() { return dt("الإدارة"); }, get title() { return dt("الفريق"); } },
  // Today this key controls only the payment-gateway page (main gateway, PayFor):
  // where every new donation's money goes. Labelled so it is granted knowingly.
  { key: "generalSettings", get group() { return dt("الإدارة"); }, get title() { return dt("إعدادات بوابات الدفع  صلاحية مالية حساسة"); } },
  { key: "logs", get group() { return dt("الإدارة"); }, get title() { return dt("السجلات المتقدمة"); } },
];

export const ACTION_PERMISSION_ROWS: {
  key: DashboardPermissionKey;
  title: string;
  description: string;
}[] = [
  {
    key: "reportsExport",
    get title() { return dt("تصدير التقارير"); },
    get description() { return dt("إظهار زر تصدير التقارير والسماح بتنزيل ملفات التقارير من لوحة التحكم."); },
  },
  {
    key: "donationsEdit",
    get title() { return dt("تعديل وإدارة التبرعات"); },
    get description() { return dt("السماح بإدارة بيانات التبرعات من الجداول مع تحديث إجماليات المشاريع والحملات تلقائيًا."); },
  },
  // The three integration levels are enforced by lib/integration-settings/{auth,api-contracts}.ts
  // but could not be granted from here, so in practice only an admin could test or change a
  // provider. Each level includes the ones below it (see integrationPermissionRank).
  {
    key: "platformConnectionsTest",
    get title() { return dt("ربط المنصات: اختبار الاتصال"); },
    get description() { return dt("عرض المنصات وتشغيل اختبار الاتصال بمزوّد (بريد، واتساب، SMS…). لا يسمح بتغيير الإعدادات."); },
  },
  {
    key: "platformConnectionsManage",
    get title() { return dt("ربط المنصات: حفظ وتفعيل الإعدادات"); },
    get description() { return dt("حفظ مفاتيح وإعدادات مزوّد وتفعيل الإعداد الجديد أو تجاهله. يشمل الاختبار. صلاحية حساسة."); },
  },
  {
    key: "platformConnectionsAdmin",
    get title() { return dt("ربط المنصات: حذف وإدارة كاملة"); },
    get description() { return dt("حذف إعدادات مزوّد وعرض حالته الكاملة. يشمل الحفظ والاختبار. صلاحية حساسة جدًا."); },
  },
  // Enforced by app/api/admin/archive/_auth.ts on every DOCUMENTS listing, but it appeared in no
  // grant screen and  unlike archiveUpload/Delete/Analyze  is not derived from "archive", so
  // nobody but an admin could hold it: a member of staff given the archive returned an
  // unexplained 403 the moment they opened المستندات. It stays a separate grant rather than
  // riding on "archive" because the two hold different things: marketing files on one side,
  // contracts and licences on the other.
  {
    key: "archiveDocuments",
    get title() { return dt("ملفات المحتوى: المستندات الحساسة"); },
    get description() { return dt("السماح بإدارة المستندات الرسمية الحساسة التي تستخدمها نماذج المحتوى، مثل العقود والتراخيص."); },
  },
];
