import { donationUsdAmount, formatTemplateMoney } from "./money";
import { prisma } from "@/lib/prisma";
import { donationMessageLocale, donationProjectSummary, templateDonorName, type DonationProjectSource } from "./donation-projects";
import { donationMoneyFields, paymentFailureText, receiptDate } from "./donation-money";
import { recurringFrequency, recurringFrequencyLabel, type RecurringFrequency } from "./recurring-cadence";

/** ---------------- types ---------------- */

export interface TemplateUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  countryName: string;
  countryCode: string;
  city: string;
  region: string;
  preferredLang: string;
}

export interface TemplateDonationItem {
  campaignTitle: string;
  amount: string;
  amountUSD: string;
  currency: string;
  shareCount: string;
}

export interface TemplateDonation {
  subscriptionId?: string;
  billingReason?: string | null;
  providerTxnType?: string | null;
  settled?: boolean;
  id: string;
  /** Effective language of this donation's notification, independent of the account preference. */
  locale?: string;
  amount: string;
  amountUSD: string;
  currency: string;
  totalAmount: string;
  /** Explicit receipt values; amount remains the legacy projects-only scalar. */
  projectsAmount?: string;
  teamSupport?: string;
  fees?: string;
  amountBreakdown?: string;
  notificationAmount?: string;
  /** One total, in the original currency and notification language. */
  receiptSummary?: string;
  displayDate?: string;
  status: string;
  /** FAILED donations only: the same reason and fix the failure page shows, in the message language. */
  failureReason?: string;
  failureFix?: string;
  createdAt: string;
  campaignTitle: string;
  itemCount: string;
  items: TemplateDonationItem[];
}

export interface TemplateTotals {
  count: string;
  amountUSD: string;
  lastAt: string;
}

/**
 * A campaign update (Update row) as a template sees it  set when an email
 * campaign was created from an update ("send this update to its donors"),
 * in the recipient's language. See lib/communication/update-campaign.ts.
 */
export interface TemplateUpdate {
  title: string;
  description: string;
  /** Photo URL, or "" (an Image block with an empty URL is dropped). */
  image: string;
  /** The video link (YouTube / Vimeo / uploaded file), or "". */
  videoUrl: string;
  /** A still of the video for email (videos cannot play inside email), or "". */
  videoThumbnail: string;
  /** The photo, else the video still: the one picture an email can always show. */
  cover: string;
  date: string;
  campaignTitle: string;
  /** The campaign page, opened on its updates, with UTM tags for attribution. */
  url: string;
  /** The campaign page's donate link. */
  donateUrl: string;
}

export interface TemplateContext {
  user: TemplateUser;
  donations: TemplateDonation[];
  totals: TemplateTotals;
  /** Set for trigger-driven flows where one specific donation is the focus */
  donation?: TemplateDonation;
  subscription?: { status?:string; id:string; frequency:RecurringFrequency; frequencyLabel:string; amount:string; currency:string; nextBillingDate:string };
  /** Set for a campaign-update email. */
  update?: TemplateUpdate;
}

/** ---------------- catalog (UI-facing) ---------------- */

export { VARIABLE_CATALOG } from "./variable-catalog";
export type { VariableEntry, VariableGroup } from "./variable-catalog";

/** ---------------- formatting helpers ---------------- */

const formatDate = (d: Date | null | undefined): string =>
  d ? new Date(d).toISOString().slice(0, 10) : "";

/** ---------------- loaders ---------------- */

const userSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  countryName: true,
  country: true,
  countryCode: true,
  city: true,
  region: true,
  preferredLang: true,
} as const;

const donationSelect = {
  id: true,
  locale: true,
  amount: true,
  amountUSD: true,
  currency: true,
  totalAmount: true,
  teamSupport: true,
  fees: true,
  paidAt: true,
  status: true,
  billingReason: true,
  providerTxnType: true,
  providerProcReturnCode: true,
  providerErrorMessage: true,
  providerTxnResult: true,
  createdAt: true,
  items: {
    select: {
      amount: true,
      amountUSD: true,
      shareCount: true,
      campaign: { select: { title: true, translations: { select: { locale: true, title: true } } } },
    },
  },
  waqfItems: {select:{amount:true,amountUSD:true,unit:true,count:true}},
  categoryItems: {
    select: { amount: true, amountUSD: true, category: { select: { name: true, translations: { select: { locale: true, name: true } } } } },
  },
} as const;

type RawDonation = DonationProjectSource & {
  id: string;
  amount: number;
  amountUSD: number | null;
  currency: string;
  totalAmount: number;
  teamSupport?: number | null;
  fees?: number | null;
  paidAt?: Date | null;
  status: string;
  createdAt: Date;
  provider?: string | null;
  providerOrderId?: string | null;
  providerRaw?: unknown;
  billingReason?: string | null;
  providerTxnType?: string | null;
  providerProcReturnCode?: string | null;
  providerErrorMessage?: string | null;
  providerTxnResult?: string | null;
  subscription?: {status?:string;id:string;frequency:string|null;amount:number;currency:string;nextBillingDate:Date|null}|null;
};

function donationToContext(d: RawDonation, locale?: string | null): TemplateDonation {
  locale = donationMessageLocale(locale, d.locale);
  const projects = donationProjectSummary({ ...d, locale });
  const items: TemplateDonationItem[] = projects.lines.map((it) => ({
    campaignTitle: it.campaignTitle,
    amount: formatTemplateMoney(it.amount, locale || d.locale, d.currency),
    amountUSD: formatTemplateMoney(donationUsdAmount({ ...it, currency: d.currency }), locale || d.locale, "USD"),
    currency: d.currency,
    shareCount: it.shareCount != null ? String(it.shareCount) : "",
  }));
  return {
    id: d.id,
    locale,
    ...donationMoneyFields({...d,frequency:d.subscription?recurringFrequency(d.subscription.frequency)??undefined:undefined}, locale || d.locale || "ar"),
    amount: formatTemplateMoney(d.amount, locale || d.locale, d.currency),
    amountUSD: formatTemplateMoney(donationUsdAmount(d), locale || d.locale, "USD"),
    currency: d.currency,
    totalAmount: formatTemplateMoney(d.totalAmount, locale || d.locale, d.currency),
    status: d.status,
    ...(d.status === "FAILED" && typeof paymentFailureText === "function" ? paymentFailureText(locale || d.locale || "ar", d) : {}),
    createdAt: formatDate(d.createdAt),
    displayDate: receiptDate(d.createdAt, locale),
    campaignTitle: projects.campaignTitle,
    itemCount: String(items.length),
    items,
  };
}

function donationsToContext(donations: RawDonation[], locale?: string | null): TemplateDonation[] {
  return donations.map((donation) => donationToContext(donation, locale));
}

function userToContext(
  u: { id: string; name: string | null; email: string | null; phone: string | null; countryName: string | null; country: string | null; countryCode: string | null; city: string | null; region: string | null; preferredLang: string | null },
  locale?: string | null,
): TemplateUser {
  return {
    id: u.id,
    name: templateDonorName(u.name, locale || u.preferredLang),
    email: u.email ?? "",
    phone: u.phone ?? "",
    countryName: u.countryName ?? u.country ?? "",
    countryCode: u.countryCode ?? "",
    city: u.city ?? "",
    region: u.region ?? "",
    preferredLang: u.preferredLang ?? "",
  };
}

export async function loadContext(userId: string, localeOverride?: string | null): Promise<TemplateContext | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: userSelect,
  });
  if (!user) return null;
  const locale = donationMessageLocale(localeOverride, user.preferredLang);

  const donations = await prisma.donation.findMany({
    where: { donorId: userId, status: "PAID" },
    select: donationSelect,
    orderBy: { createdAt: "desc" },
  });

  const usd = donations.map(donationUsdAmount);
  const totalUSD = usd.some((n) => n === null) ? null : usd.reduce<number>((s, n) => s + (n ?? 0), 0);
  const lastAt = donations[0]?.createdAt ?? null;

  return {
    user: userToContext(user, locale),
    donations: donationsToContext(donations as RawDonation[], locale),
    totals: {
      count: String(donations.length),
      amountUSD: formatTemplateMoney(totalUSD, locale, "USD"),
      lastAt: formatDate(lastAt),
    },
  };
}

/**
 * Loads context for a single donation as the focus event (used by event triggers).
 * The donor's full PAID history is also exposed via {{#donations}} so templates
 * built for manual sends still work in trigger flows.
 */
export async function loadContextForDonation(
  donationId: string,
  localeOverride?: string | null,
): Promise<TemplateContext | null> {
  const donation = await prisma.donation.findUnique({
    where: { id: donationId },
    // Notifications use the saved donor currency and total only; bank request
    // snapshots are not needed and must not enter template rendering.
    select: { ...donationSelect, donorId: true, subscription: {select:{id:true,status:true,frequency:true,amount:true,currency:true,nextBillingDate:true}} },
  });
  if (!donation) return null;
  const base = await loadContext(donation.donorId, localeOverride || donation.locale);
  if (!base) return null;
  return {
    ...base,
    donation: { ...donationToContext(donation as RawDonation, donationMessageLocale(localeOverride, donation.locale, base.user.preferredLang)), subscriptionId: donation.subscription?.id, billingReason: donation.billingReason, providerTxnType: donation.providerTxnType, settled: donation.status === "PAID" && donation.paidAt != null },
    subscription: subscriptionToContext(donation.subscription, donationMessageLocale(localeOverride, donation.locale, base.user.preferredLang)),
  };
}

function subscriptionToContext(subscription:RawDonation["subscription"],locale:string):TemplateContext["subscription"] {
  if(!subscription)return undefined;const frequency=recurringFrequency(subscription.frequency);if(!frequency)return undefined;
  return {status:subscription.status,id:subscription.id,frequency,frequencyLabel:recurringFrequencyLabel(frequency,locale),amount:formatTemplateMoney(subscription.amount,locale,subscription.currency),currency:subscription.currency,nextBillingDate:formatDate(subscription.nextBillingDate)};
}

export async function loadContextForSubscription(subscriptionId:string,userId?:string):Promise<TemplateContext|null> {
  const subscription=await prisma.subscription.findUnique({where:{id:subscriptionId},select:{id:true,status:true,donorId:true,frequency:true,amount:true,currency:true,nextBillingDate:true}});
  if(!subscription||userId&&subscription.donorId!==userId)return null;
  const context=await loadContext(subscription.donorId);return context?{...context,subscription:subscriptionToContext(subscription,context.user.preferredLang)}:null;
}

export async function loadContextsForUserIds(
  ids: string[],
  localeOverride?: string | null,
): Promise<Map<string, TemplateContext>> {
  if (ids.length === 0) return new Map();
  const [users, donations] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: userSelect }),
    prisma.donation.findMany({
      where: { donorId: { in: ids }, status: "PAID" },
      select: { ...donationSelect, donorId: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const byDonor = new Map<string, RawDonation[]>();
  for (const d of donations) {
    const arr = byDonor.get(d.donorId) ?? [];
    arr.push(d as RawDonation);
    byDonor.set(d.donorId, arr);
  }

  const out = new Map<string, TemplateContext>();
  for (const u of users) {
    const locale = donationMessageLocale(localeOverride, u.preferredLang);
    const ds = byDonor.get(u.id) ?? [];
    const usd = ds.map(donationUsdAmount);
    const totalUSD = usd.some((n) => n === null) ? null : usd.reduce<number>((s, n) => s + (n ?? 0), 0);
    const lastAt = ds[0]?.createdAt ?? null;
    out.set(u.id, {
      user: userToContext(u, locale),
      donations: donationsToContext(ds, locale),
      totals: {
        count: String(ds.length),
        amountUSD: formatTemplateMoney(totalUSD, locale, "USD"),
        lastAt: formatDate(lastAt),
      },
    });
  }
  return out;
}

/** ---------------- merge engine ---------------- */

const SECTION_RE = /\{\{#\s*([a-zA-Z0-9_.]+)\s*\}\}([\s\S]*?)\{\{\/\s*\1\s*\}\}/g;
const VAR_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

function lookup(path: string, scope: Record<string, unknown>): unknown {
  const parts = path.split(".");
  let cur: unknown = scope;
  for (const p of parts) {
    if (cur && typeof cur === "object" && p in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return cur;
}

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export function escapeHtmlValue(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

function renderInScope(template: string, scope: Record<string, unknown>, escape = false): string {
  // Expand sections (loops) first  recursively, so nested loops work.
  const expanded = template.replace(SECTION_RE, (_, path: string, inner: string) => {
    const target = lookup(path, scope);
    if (!Array.isArray(target)) return "";
    return target
      .map((item) => {
        const childScope =
          item != null && typeof item === "object"
            ? { ...scope, ...(item as Record<string, unknown>) }
            : { ...scope, item };
        return renderInScope(inner, childScope, escape);
      })
      .join("");
  });
  return expanded.replace(VAR_RE, (_, name: string) => {
    const v = lookup(name, scope);
    if (v == null) return "";
    return escape ? escapeHtmlValue(String(v)) : String(v);
  });
}

function templateScope(ctx: TemplateContext): Record<string, unknown> {
  return {
    user: ctx.user,
    totals: ctx.totals,
    donations: ctx.donations,
    donation: ctx.donation,
    subscription: ctx.subscription,
    update: ctx.update,
  };
}

export function mergeText(template: string, ctx: TemplateContext): string {
  if (!template) return template;
  return renderInScope(template, templateScope(ctx));
}

/** Like mergeText, but every merged VALUE is HTML-escaped: for text that lands in raw HTML. */
function mergeHtml(template: string, ctx: TemplateContext): string {
  if (!template) return template;
  return renderInScope(template, templateScope(ctx), true);
}

/** Walks a TReaderDocument JSON tree and merges every string leaf. */
export function mergeDocument<T>(doc: T, ctx: TemplateContext): T {
  if (doc == null) return doc;
  if (typeof doc === "string") return mergeText(doc, ctx) as unknown as T;
  if (Array.isArray(doc)) return doc.map((x) => mergeDocument(x, ctx)) as unknown as T;
  if (typeof doc === "object") {
    const node = doc as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      out[k] = mergeDocument(v, ctx);
    }
    // A raw-HTML block is rendered as markup, so a donor's name or city (typed by them) must not be
    // able to bring tags into every message built from the template: its values are escaped. The
    // template's own HTML is untouched. Text and Heading blocks are escaped when they are rendered.
    if (node.type === "Html") {
      const props = (node.data as { props?: { contents?: unknown } } | undefined)?.props;
      if (props && typeof props.contents === "string") {
        const mergedData = out.data as { props: Record<string, unknown> };
        mergedData.props = { ...mergedData.props, contents: mergeHtml(props.contents, ctx) };
      }
    }
    return out as unknown as T;
  }
  return doc;
}
