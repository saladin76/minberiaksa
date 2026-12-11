"use client";

import { Fragment, useEffect, useState } from "react";
import { ChevronDown, ExternalLink, FileText, Loader2, Receipt, Settings2 } from "lucide-react";
import { EmptyState } from "@/components/dashboard/EmptyState";
import { dt } from "@/lib/dashboard/i18n";
import type { DonationMessage } from "@/lib/dashboard/donor-file-messages";
import { CHANNEL_LABEL, EVENT_LABEL, REASON_LABEL, STATE_LABEL, STATE_TONE, STATUS_DETAIL } from "@/components/dashboard/donor-file/message-labels";
import { DonationFinancialStatus } from "./DonationFinancialStatus";
import type { DonationFinancialSummary } from "@/lib/dashboard/donation-financial-summary";

import { SUBSCRIPTION_LIFECYCLE_LABELS, type SubscriptionLifecycle } from "@/lib/donations/subscription-lifecycle";

export type DonorSubscription = { kind?: "RAMADAN" | "RECURRING"; id: string; status: string; lifecycle: SubscriptionLifecycle; activated: boolean; frequency: Frequency; amount: number; currency: string; provider: string; lastBillingDate: string | null; nextBillingDate: string | null; chargeAttempts: number; lastChargeError: string | null; projects: string[] };

type Outcome = "SUCCESS" | "PENDING" | "FAILED";
type Frequency = "DAILY" | "FRIDAY" | "MONTHLY";

export interface DonationRow {
  ramadan?: boolean;
  waqf?: { unit: string; count: number }[];
  deliveries?: DonationMessage[];
  id: string;
  outcome: Outcome;
  financialSummary?: DonationFinancialSummary | null;
  failure?: { key: string; code: string | null; message: string | null } | null;
  recoveredLater?: boolean;
  certificates?: { id?: string; serial: string; type: string; count: number; dedicatedTo: string | null }[];
  subscriptionId: string | null;
  frequency: Frequency | null;
  amount: number;
  amountUSD: number;
  currency: string;
  paymentMethod: "CARD" | "PAYPAL" | "BANK_TRANSFER" | null;
  createdAt: string;
  paidAt: string | null;
  campaigns: { id: string; title: string }[];
  categories: { id: string; name: string }[];
  referral: { id: string; code: string } | null;
}

const FREQUENCY_LABEL: Record<Frequency, string> = {
  get DAILY() { return dt("يومي"); },
  get FRIDAY() { return dt("تبرع كل جمعة"); },
  get MONTHLY() { return dt("شهري"); },
};

const METHOD_LABEL: Record<"CARD" | "PAYPAL" | "BANK_TRANSFER", string> = {
  get CARD() { return dt("بطاقة"); },
  PAYPAL: "PayPal",
  get BANK_TRANSFER() { return dt("تحويل بنكي"); },
};

/** The catalogue's reading of a bank refusal, in the dashboard's words. Keys: lib/donations/payment-error-catalog. */
export const FAILURE_LABEL: Record<string, string> = {
  get insufficientFunds() { return dt("رصيد غير كافٍ"); },
  get cardDeclined() { return dt("البنك رفض البطاقة"); },
  get expiredCard() { return dt("البطاقة منتهية الصلاحية"); },
  get invalidCvc() { return dt("رمز الأمان غير صحيح"); },
  get incorrectNumber() { return dt("رقم البطاقة غير صحيح"); },
  get lostOrStolen() { return dt("بطاقة مبلَّغ عن فقدها أو سرقتها"); },
  get doNotHonor() { return dt("البنك رفض العملية دون ذكر سبب"); },
  get limitExceeded() { return dt("تجاوز حد البطاقة"); },
  get currencyNotSupported() { return dt("البطاقة لا تقبل هذه العملة"); },
  get authenticationFailed() { return dt("لم يكتمل التحقق من البطاقة (3D)"); },
  get processingError() { return dt("خطأ معالجة عند البنك"); },
  get networkError() { return dt("انقطاع الاتصال بالبنك"); },
  get issuerUnavailable() { return dt("بنك المتبرع غير متاح"); },
  get fraudSuspected() { return dt("حظر أمني من البنك (اشتباه)"); },
  get generic() { return dt("سبب غير مصنَّف"); },
};

/** Same date-over-time cell as the day-of-month drill-down, in Europe/Istanbul. */
function formatDateTime(value: string | null): { date: string; time: string } | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return {
    date: d.toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "Europe/Istanbul" }),
    time: d.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZone: "Europe/Istanbul",
    }),
  };
}

/**
 * Every donation of one donor, for the dashboard user-profile dialog. Laid out like
 * the «الوارد حسب يوم الشهر» drill-down so it reads as the same object. Opens on «الكل»:
 * every attempt, each failed one with the bank's reason; «الناجحة» narrows to the rows
 * «الإجمالي» counts.
 */
export function UserDonationsTable({
  userId,
  formatMoney,
  detailed = false,
  section = "all",
  pageSize = 25,
  onLoaded,
}: {
  userId: string;
  formatMoney: (value: number) => string;
  /** The full donor page: rows open to their documents and messages, plans link to their management. */
  detailed?: boolean;
  /** Which half to draw: the plans, the donation history, or both (the dialog). */
  section?: "all" | "plans" | "history";
  pageSize?: number;
  onLoaded?: (data: { rows: DonationRow[]; subscriptions: DonorSubscription[] }) => void;
}) {
  const [rows, setRows] = useState<DonationRow[]>([]);
  const [subscriptions, setSubscriptions] = useState<DonorSubscription[]>([]);
  const [kind, setKind] = useState<"all" | "once" | "recurring" | "ramadan">("all");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The donor's file shows every attempt by default (owner decision, 2026-12-07): attempts hidden from the
  // home dashboard are read here, each failed one with its reason.
  const [showAll, setShowAll] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRows([]);
    setSubscriptions([]);
    setError(null);
    fetch(`/api/users/${userId}/donations${detailed ? "?deliveries=1" : ""}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || dt("تعذّر تحميل التبرعات"));
        return data;
      })
      .then((data) => {
        if (!cancelled) {
          const nextRows = Array.isArray(data.rows) ? data.rows : [];
          const nextPlans = Array.isArray(data.subscriptions) ? data.subscriptions : [];
          setRows(nextRows);
          setSubscriptions(nextPlans);
          onLoaded?.({ rows: nextRows, subscriptions: nextPlans });
        }
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onLoaded is a callback, not an input
  }, [userId, detailed, reload]);

  const recurringPlans = subscriptions.filter((plan) => plan.kind !== "RAMADAN");
  const ramadanPlans = subscriptions.filter((plan) => plan.kind === "RAMADAN");
  const hasRamadanRows = rows.some((row) => row.ramadan);
  const selectedRows = rows.filter((row) =>
    kind === "all" ? true
      : kind === "ramadan" ? Boolean(row.ramadan)
      : kind === "recurring" ? Boolean(row.subscriptionId) && !row.ramadan
      : !row.subscriptionId);
  const successCount = selectedRows.filter(row => row.outcome === "SUCCESS").length;
  const visible = showAll ? selectedRows : selectedRows.filter((r) => r.outcome === "SUCCESS");
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const current = Math.min(page, pages);
  const paged = visible.slice((current - 1) * pageSize, current * pageSize);
  const planOf = new Map(subscriptions.map(plan => [plan.id, plan]));

  const waqfLabel = (w: { unit: string; count: number }) =>
    w.unit === "METER" ? dt("وقف · {0} متر", [w.count]) : dt("وقف · {0} سهم", [w.count]);
  const projectsOf = (r: DonationRow) =>
    [...r.campaigns.map((c) => c.title), ...(r.campaigns.length ? [] : r.categories.map((c) => c.name)), ...(r.waqf ?? []).map(waqfLabel)].join(" · ");
  const cadenceOf = (r: DonationRow) => (r.ramadan ? dt("جدولة رمضان") : r.frequency ? FREQUENCY_LABEL[r.frequency] : dt("مرة واحدة"));

  // Plain anchors, not next/link: this table is also rendered outside the app router (the isolated browser gate).
  const planCard = (plan: DonorSubscription) => (
    <div key={plan.id} className="rounded border bg-background p-3 text-xs space-y-1.5" data-plan={plan.id}>
      <div className="flex flex-wrap justify-between gap-2"><strong>{plan.kind === "RAMADAN" ? dt("جدولة رمضان") : FREQUENCY_LABEL[plan.frequency]} · <span dir="ltr">{plan.amount} {plan.currency}</span></strong><span className={plan.lifecycle === "ACTIVE" ? "text-emerald-700" : plan.lifecycle === "PAYMENT_FAILED" ? "text-red-700" : "text-amber-800"}>{dt(SUBSCRIPTION_LIFECYCLE_LABELS[plan.lifecycle])}</span></div>
      <p className="text-muted-foreground">{[...plan.projects, plan.provider].filter(Boolean).join(" · ")}</p>
      {!plan.activated && <p>{dt("لم تنجح أول دفعة؛ هذه محاولة اشتراك وليست اشتراكًا نشطًا.")}</p>}
      {plan.lastBillingDate && <p>{dt("آخر دفعة مؤكدة")}: {formatDateTime(plan.lastBillingDate)?.date}</p>}
      {plan.lifecycle === "ACTIVE" && plan.nextBillingDate && <p>{plan.kind === "RAMADAN" ? dt("السحب القادم") : dt("التجديد القادم")}: {formatDateTime(plan.nextBillingDate)?.date}</p>}
      {plan.lifecycle === "PAYMENT_FAILED" && <p>{plan.status === "ACTIVE" ? dt("إعادة المحاولة مجدولة؛ يحتاج متابعة الفريق.") : dt("توقفت المحاولات؛ يحتاج متابعة الفريق.")}</p>}
      {plan.lastChargeError && <p dir="auto" className="break-words rounded bg-red-50 p-2 text-red-700">{dt("سبب التعثر")}: {plan.lastChargeError}</p>}
      {!plan.lastChargeError && plan.lifecycle === "PAYMENT_FAILED" && <p>{dt("سبب التعثر غير مسجل؛ راجع تفاصيل بوابة الدفع.")}</p>}
      {detailed && (
        <a href={`/dashboard/monthly?userId=${userId}&subscriptionId=${plan.id}`} data-manage-plan className="inline-flex min-h-8 items-center gap-1 font-semibold text-brand hover:underline">
          <Settings2 className="h-3.5 w-3.5" />{dt("إدارة هذا الاشتراك")}
        </a>
      )}
    </div>
  );

  const amountCell = (r: DonationRow) => (
    <>
      <span className="font-semibold tabular-nums text-slate-900">
        {r.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} {r.currency}
      </span>
      {r.currency !== "USD" && r.amountUSD > 0 ? (
        <span className="block text-[10px] text-slate-500 tabular-nums">≈ {formatMoney(r.amountUSD)}</span>
      ) : null}
      <span className="block text-[10px] text-slate-500">{cadenceOf(r)}</span>
      {r.subscriptionId && planOf.get(r.subscriptionId) && <span className="block text-[10px] text-amber-800">{dt(SUBSCRIPTION_LIFECYCLE_LABELS[planOf.get(r.subscriptionId)!.lifecycle])}</span>}
    </>
  );

  const statusCell = (r: DonationRow) => (
    <>
      <DonationFinancialStatus donation={{status:r.outcome === "FAILED" ? "FAILED" : "PAID",paidAt:r.paidAt,financialSummary:r.financialSummary}} />
      {r.outcome === "FAILED" ? (
        <div className="mt-1 max-w-[220px] space-y-0.5 text-[10px] leading-snug">
          <p className="font-semibold text-red-700">
            {r.failure ? FAILURE_LABEL[r.failure.key] ?? FAILURE_LABEL.generic : FAILURE_LABEL.generic}
            {r.failure?.code ? <span className="ms-1 font-mono font-normal text-red-600" dir="ltr">({r.failure.code})</span> : null}
          </p>
          {r.failure?.message ? (
            <p className="break-words text-slate-500" dir="auto" title={dt("رسالة البنك كما وردت")}>{r.failure.message}</p>
          ) : (
            <p className="text-slate-400">{dt("لم يُرجع البنك رسالة")}</p>
          )}
          {r.recoveredLater ? <p className="text-emerald-700">{dt("تبرع المتبرع بنجاح خلال 24 ساعة بعدها")}</p> : null}
        </div>
      ) : null}
      {r.certificates?.length ? (
        <ul className="mt-1 max-w-[240px] space-y-0.5 text-[10px] leading-snug" data-certificates>
          {r.certificates.map((c) => (
            <li key={c.serial} className="text-slate-600">
              <b className="text-amber-800">{c.type === "THANKS" ? dt("شهادة شكر") : c.type === "METER" ? dt("شهادة وقف · {0} متر", [c.count]) : dt("شهادة وقف · {0} سهم", [c.count])}</b>
              <span className="ms-1 whitespace-nowrap font-mono" dir="ltr">{c.serial}</span>
              {c.dedicatedTo ? <span className="block text-slate-500" dir="auto">{dt("عن")}: {c.dedicatedTo}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );

  /** What the full page adds under a row: the donation's documents and every message sent about it. */
  const detailPanel = (r: DonationRow) => (
    <div className="space-y-2 bg-slate-50/70 px-3 py-3 text-xs" data-donation-detail={r.id}>
      <div className="flex flex-wrap gap-2">
        <a href={`/dashboard?donationId=${r.id}`} data-open-donation className="inline-flex min-h-9 items-center gap-1 rounded border bg-background px-3 font-semibold text-brand hover:bg-slate-50">
          <ExternalLink className="h-3.5 w-3.5" />{dt("تفاصيل التبرع")}
        </a>
        {r.outcome === "SUCCESS" && (
          <a href={`/api/receipts/${r.id}?inline=1`} target="_blank" rel="noopener noreferrer" data-open-receipt className="inline-flex min-h-9 items-center gap-1 rounded border bg-background px-3 font-semibold text-brand hover:bg-slate-50">
            <FileText className="h-3.5 w-3.5" />{dt("الإيصال")}
          </a>
        )}
        {(r.certificates ?? []).map((c) => {
          // These are the donation's own certificates (model `Certificate`, issued automatically on
          // confirmation)  not the dashboard's separate manually-issued documents (`IssuedCertificate`),
          // so they are read back through the same routes the donor's own success/account pages use
          // (`/api/certificates/thanks/:donationId`, `/api/certificates/waqf/:certificateId`), never
          // through `/api/certificates/issued/:id/preview`, which only knows the manual kind and 404s on
          // these ids (caught in review on PR #375: the admin session already grants both routes access,
          // via `authorizeDonationAccess`'s own "revenue" check, with no token needed here).
          const href = c.type === "THANKS" ? `/api/certificates/thanks/${r.id}?inline=1` : c.id ? `/api/certificates/waqf/${c.id}?inline=1` : null;
          if (!href) return null;
          return (
            <a key={c.serial} href={href} target="_blank" rel="noopener noreferrer" data-open-certificate className="inline-flex min-h-9 items-center gap-1 rounded border bg-background px-3 font-semibold text-amber-800 hover:bg-amber-50">
              <FileText className="h-3.5 w-3.5" />{c.type === "THANKS" ? dt("شهادة شكر") : dt("شهادة الوقف")}
            </a>
          );
        })}
      </div>
      {r.deliveries === undefined ? null : r.deliveries.length === 0 ? (
        <p className="text-slate-500" data-no-deliveries>{dt("لا توجد رسالة مسجّلة عن هذا التبرع.")}</p>
      ) : (
        <ul className="space-y-1.5" data-deliveries>
          {r.deliveries.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${STATE_TONE[m.state]}`}>
                {STATE_LABEL[m.state]}{STATUS_DETAIL[m.status] ? ` · ${STATUS_DETAIL[m.status]}` : ""}
              </span>
              <span className="font-semibold text-slate-800">{CHANNEL_LABEL[m.channel] ?? m.channel}</span>
              <span className="text-slate-600">{(m.event && EVENT_LABEL[m.event]) || m.templateName || dt("رسالة")}</span>
              <span className="text-[10px] text-slate-400 tabular-nums" dir="ltr">{formatDateTime(m.at)?.date} {formatDateTime(m.at)?.time}</span>
              {m.reason ? <span className="basis-full text-[11px] text-red-700">{REASON_LABEL[m.reason]}{m.reason === "other" && m.error ? `: ${m.error}` : ""}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  const toggle = (id: string) => setOpen((value) => (value === id ? null : id));
  const pick = (value: typeof kind) => { setKind(value); setPage(1); setOpen(null); };

  const plansBlock = (
    <>
      <section className="rounded-md border border-border bg-muted/30 p-3" aria-label={dt("الاشتراكات الدورية")}>
        <h3 className="text-xs font-semibold mb-2">{dt("الاشتراكات الدورية")}</h3>
        {loading ? <p className="text-xs text-muted-foreground">{dt("جاري التحميل…")}</p> : error ? <p role="alert" className="text-xs text-red-700">{error}</p> : !recurringPlans.length ? <p className="text-xs text-muted-foreground">{dt("لا توجد اشتراكات دورية")}</p> : <div className="grid gap-2">
          {recurringPlans.map(planCard)}
        </div>}
      </section>
      {ramadanPlans.length > 0 && (
        <section className="rounded-md border border-amber-200 bg-amber-50/40 p-3" aria-label={dt("جدولة رمضان")} data-ramadan-schedules>
          <h3 className="text-xs font-semibold mb-1">{dt("جدولة رمضان")}</h3>
          <p className="mb-2 text-[11px] text-muted-foreground">{dt("تبرع رمضاني مجدول على أيام الشهر، وليس اشتراكًا دوريًا.")}</p>
          <div className="grid gap-2">{ramadanPlans.map(planCard)}</div>
        </section>
      )}
    </>
  );

  const kinds: Array<[typeof kind, string]> = [["all", "كل التبرعات"], ["once", "مرة واحدة"], ["recurring", "دوري"], ...(hasRamadanRows ? [["ramadan", "رمضان"] as [typeof kind, string]] : [])];

  const historyBlock = (
      <div className="rounded-md border border-border bg-muted/30">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
          <Receipt className="w-3.5 h-3.5" />
          {dt("سجل التبرعات")}
        </h3>
        <div className="flex rounded-md border border-border bg-background p-0.5">
          {(
            [
              { all: false, label: dt("الناجحة"), count: successCount },
              { all: true, label: dt("الكل"), count: selectedRows.length },
            ]
          ).map((opt) => (
            <button
              key={String(opt.all)}
              type="button"
              onClick={() => { setShowAll(opt.all); setPage(1); setOpen(null); }}
              aria-pressed={showAll === opt.all}
              className={`rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                showAll === opt.all ? "bg-brand text-white" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {opt.label} <span className="tabular-nums opacity-80">({opt.count})</span>
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 p-2" aria-label={dt("نوع التبرع")}>
        {kinds.map(([value, label]) => <button key={value} type="button" aria-pressed={kind === value} onClick={() => pick(value)} className={`min-h-8 rounded border px-3 py-1 text-xs ${kind === value ? "bg-brand text-white" : "bg-background"}`}>{dt(label)}</button>)}
      </div>
      <div className={detailed ? "" : "max-h-[320px] overflow-auto"}>
        {loading ? (
          <div className="py-10 text-center">
            <Loader2 className="w-5 h-5 animate-spin mx-auto text-brand" />
          </div>
        ) : error ? (
          <div className="m-3 space-y-2 text-center" data-donations-error>
            <EmptyState title={dt("تعذّر تحميل التبرعات")} description={error} />
            <button type="button" onClick={() => setReload((n) => n + 1)} className="min-h-9 rounded border bg-background px-4 text-xs font-semibold">{dt("إعادة المحاولة")}</button>
          </div>
        ) : visible.length === 0 ? (
          <EmptyState title={dt("لا توجد تبرعات")} className="m-3" />
        ) : (
          <>
          {/* Phones: one card per donation. Six columns do not fit 375px, and a sideways-scrolling table hides the status. */}
          <ul className="divide-y divide-slate-100 sm:hidden" data-donation-cards>
            {paged.map((r) => {
              const when = formatDateTime(r.paidAt ?? r.createdAt);
              const projects = projectsOf(r);
              return (
                <li key={r.id} className="bg-background">
                  <div className="space-y-1.5 px-3 py-2.5 text-xs">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">{amountCell(r)}</div>
                      <div className="shrink-0 text-end text-slate-600 tabular-nums">
                        {when ? <><span className="block">{when.date}</span><span className="block text-[10px] text-slate-400" dir="ltr">{when.time}</span></> : "—"}
                      </div>
                    </div>
                    <div>{statusCell(r)}</div>
                    <p className="text-slate-600">{projects || "—"}</p>
                    <p className="text-[11px] text-slate-500">
                      {r.paymentMethod ? METHOD_LABEL[r.paymentMethod] : "—"}{r.referral ? ` · ${r.referral.code}` : ""}
                    </p>
                    {detailed && (
                      <button type="button" onClick={() => toggle(r.id)} aria-expanded={open === r.id} className="inline-flex min-h-9 items-center gap-1 font-semibold text-brand">
                        <ChevronDown className={`h-4 w-4 transition-transform ${open === r.id ? "rotate-180" : ""}`} />{dt("المستندات والرسائل")}
                      </button>
                    )}
                  </div>
                  {detailed && open === r.id ? detailPanel(r) : null}
                </li>
              );
            })}
          </ul>
          <table className="hidden w-full text-xs text-start leading-snug sm:table">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-slate-200 bg-slate-50/95 backdrop-blur">
                <th className="text-start py-2 px-3 text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                  {dt("التاريخ")}</th>
                <th className="text-start py-2 px-3 text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                  {dt("المبلغ")}</th>
                <th className="text-start py-2 px-3 text-[11px] font-semibold text-slate-500">
                  {dt("الحالة")}</th>
                <th className="text-start py-2 px-3 text-[11px] font-semibold text-slate-500">
                  {dt("المشروع / الفئة")}</th>
                <th className="text-start py-2 px-3 text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                  {dt("طريقة الدفع")}</th>
                <th className="text-start py-2 px-3 text-[11px] font-semibold text-slate-500">
                  {dt("الإحالة")}</th>
                {detailed && <th className="w-8 py-2 px-2"><span className="sr-only">{dt("المستندات والرسائل")}</span></th>}
              </tr>
            </thead>
            <tbody>
              {paged.map((r) => {
                // A settled row is dated by when the money landed; anything else by when it was attempted.
                const when = formatDateTime(r.paidAt ?? r.createdAt);
                const projects = projectsOf(r);
                return (
                  <Fragment key={r.id}>
                  <tr className="border-b border-slate-100 bg-background hover:bg-slate-50/60 transition-colors">
                    <td className="py-2 px-3 text-slate-600 tabular-nums whitespace-nowrap">
                      {when ? (
                        <div className="flex flex-col leading-tight">
                          <span>{when.date}</span>
                          <span className="text-[10px] text-slate-400" dir="ltr">{when.time}</span>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">{amountCell(r)}</td>
                    <td className="py-2 px-3">{statusCell(r)}</td>
                    <td className="py-2 px-3 text-slate-600 max-w-[180px]">
                      {projects ? (
                        <span className="block truncate" title={projects}>{projects}</span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                      {r.paymentMethod ? METHOD_LABEL[r.paymentMethod] : <span className="text-slate-400">—</span>}
                    </td>
                    <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                      {r.referral ? r.referral.code : <span className="text-slate-400">—</span>}
                    </td>
                    {detailed && (
                      <td className="py-2 px-2">
                        <button type="button" onClick={() => toggle(r.id)} aria-expanded={open === r.id} aria-label={dt("المستندات والرسائل")} title={dt("المستندات والرسائل")} data-toggle-detail className="inline-flex h-8 w-8 items-center justify-center rounded border bg-background text-slate-600 hover:text-brand">
                          <ChevronDown className={`h-4 w-4 transition-transform ${open === r.id ? "rotate-180" : ""}`} />
                        </button>
                      </td>
                    )}
                  </tr>
                  {detailed && open === r.id ? <tr><td colSpan={7} className="p-0">{detailPanel(r)}</td></tr> : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          </>
        )}
      </div>
      {!loading && !error && pages > 1 && (
        <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs" data-donations-pager>
          <button type="button" disabled={current <= 1} onClick={() => { setPage(current - 1); setOpen(null); }} className="min-h-8 rounded border bg-background px-3 disabled:opacity-40">{dt("السابق")}</button>
          <span className="tabular-nums text-muted-foreground" dir="ltr">{current} / {pages}</span>
          <button type="button" disabled={current >= pages} onClick={() => { setPage(current + 1); setOpen(null); }} className="min-h-8 rounded border bg-background px-3 disabled:opacity-40">{dt("التالي")}</button>
        </div>
      )}
      </div>
  );

  return (
    <div className="space-y-3">
      {section !== "history" && plansBlock}
      {section !== "plans" && historyBlock}
    </div>
  );
}
