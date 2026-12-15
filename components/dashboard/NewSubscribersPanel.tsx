"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, Loader2, TrendingDown, TrendingUp, UserPlus } from "lucide-react";
import { dt, dashDir, dashIntl } from "@/lib/dashboard/i18n";
import type { NewSubscriberMonth } from "@/lib/dashboard/new-subscribers";

type Payload = { months: NewSubscriberMonth[]; totals: Omit<NewSubscriberMonth, "month">; currentMonth: string; truncated?: boolean };
type MetricKey = "activated" | "newDonors" | "monthlyUSD";

const RANGES = [6, 12, 24, 36] as const;
const METRICS: { key: MetricKey; label: string }[] = [
  { key: "activated", label: "اشتراكات جديدة" },
  { key: "newDonors", label: "متبرعون جدد" },
  { key: "monthlyUSD", label: "قيمتها الشهرية" },
];

export type NewSubscribersFilters = { categoryId: string; campaignId: string; frequency: string };

function monthLabel(month: string, style: "short" | "long" = "short") {
  const [year, number] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(dashIntl("ar-EG"), { month: style, year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year!, number! - 1, 1)));
}

function usd(value: number) {
  return new Intl.NumberFormat(dashIntl("en-US"), { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
}

/**
 * Month-by-month new subscribers for the recurring-donations page. "New" means a plan whose first
 * payment settled (a checkout that was never paid is shown apart), counted in the Istanbul calendar
 * month it was created. Follows the page's category, campaign and cadence filters; the window
 * (6 to 36 months, ending at any month) and the metric shown are the admin's choice.
 */
export function NewSubscribersPanel({ filters }: { filters: NewSubscribersFilters }) {
  const [months, setMonths] = useState<(typeof RANGES)[number]>(12);
  const [endMonth, setEndMonth] = useState("");
  const [metric, setMetric] = useState<MetricKey>("activated");
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const { categoryId, campaignId, frequency } = filters;
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError(false);
    try {
      const params = new URLSearchParams({ months: String(months) });
      if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(endMonth)) params.set("end", endMonth);
      if (categoryId !== "all") params.set("categoryId", categoryId);
      if (campaignId !== "all") params.set("campaignId", campaignId);
      if (frequency !== "all") params.set("frequency", frequency);
      const response = await fetch(`/api/admin/subscriptions/overview/new-subscribers?${params}`, { cache: "no-store", signal });
      if (!response.ok) throw new Error();
      setData(await response.json());
    } catch (cause) {
      if ((cause as { name?: string }).name !== "AbortError") setError(true);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [months, endMonth, categoryId, campaignId, frequency]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const rows = useMemo(() => data?.months ?? [], [data]);
  const last = rows.at(-1);
  const previous = rows.at(-2);
  const delta = last && previous ? last.activated - previous.activated : null;
  const average = rows.length ? (data?.totals.activated ?? 0) / rows.length : 0;
  const chart = useMemo(() => rows.map((row) => ({ month: row.month, label: monthLabel(row.month), value: row[metric] })), [rows, metric]);

  const exportCsv = () => {
    const header = ["month", "created", "activated", "awaiting_first_payment", "new_donors", "cancelled_since", "monthly_usd"];
    const lines = rows.map((row) => [row.month, row.created, row.activated, row.awaitingFirstPayment, row.newDonors, row.cancelledSince, row.monthlyUSD].join(","));
    const url = URL.createObjectURL(new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = `new-subscribers-${rows[0]?.month ?? ""}_${last?.month ?? ""}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5" dir={dashDir()} aria-labelledby="new-subscribers-title" data-new-subscribers>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand"><UserPlus className="h-[18px] w-[18px]" /></span>
          <div className="min-w-0">
            <h2 id="new-subscribers-title" className="text-[15px] font-semibold leading-tight text-slate-900">{dt("المشتركون الجدد شهريًا")}</h2>
            <p className="text-xs text-slate-500">{dt("اشتراك جديد = اشتراك دُفعت أول دفعة له، ويُحسب في الشهر الذي أُنشئ فيه. يتبع تصفية الدورية والتصنيف والمشروع في الصفحة.")}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label={dt("عدد الأشهر")}>
            {RANGES.map((range) => (
              <button key={range} type="button" aria-pressed={months === range} onClick={() => setMonths(range)}
                className={`rounded-md px-2.5 py-1.5 font-semibold ${months === range ? "bg-brand text-white" : "text-slate-600 hover:bg-slate-50"}`}>{range} {dt("شهرًا")}</button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-slate-600">{dt("حتى شهر")}
            <input type="month" value={endMonth} max={data?.currentMonth} onChange={(event) => setEndMonth(event.target.value)} className="h-8 rounded-md border border-slate-200 bg-white px-2" />
          </label>
          {endMonth ? <button type="button" onClick={() => setEndMonth("")} className="rounded-md border px-2 py-1.5 text-slate-600">{dt("الشهر الحالي")}</button> : null}
          <button type="button" onClick={exportCsv} disabled={!rows.length} className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-semibold text-slate-700 disabled:opacity-50"><Download className="h-3.5 w-3.5" />CSV</button>
        </div>
      </div>

      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{dt("تعذّر تحميل المشتركين الجدد.")}
          <button type="button" onClick={() => void load()} className="rounded-md border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold">{dt("إعادة المحاولة")}</button></div>
      ) : !data && loading ? (
        <div className="flex h-40 items-center justify-center text-slate-400"><Loader2 className="h-5 w-5 animate-spin" aria-label={dt("جاري التحميل...")} /></div>
      ) : data ? (
        <div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border bg-slate-50 p-3">
              <p className="text-xs text-slate-500">{last ? monthLabel(last.month, "long") : dt("الشهر الأخير")}</p>
              <p className="text-2xl font-bold tabular-nums text-slate-900">{last?.activated ?? 0}</p>
              {delta !== null ? (
                <p className={`mt-1 inline-flex items-center gap-1 text-xs font-semibold ${delta > 0 ? "text-emerald-700" : delta < 0 ? "text-rose-700" : "text-slate-500"}`}>
                  {delta > 0 ? <TrendingUp className="h-3.5 w-3.5" /> : delta < 0 ? <TrendingDown className="h-3.5 w-3.5" /> : null}
                  {delta > 0 ? "+" : ""}{delta} {dt("عن الشهر السابق")}
                </p>
              ) : null}
            </div>
            <div className="rounded-xl border bg-slate-50 p-3"><p className="text-xs text-slate-500">{dt("إجمالي الفترة")}</p><p className="text-2xl font-bold tabular-nums text-slate-900">{data.totals.activated}</p><p className="mt-1 text-xs text-slate-500">{dt("بمتوسط")} {average.toFixed(1)} {dt("شهريًا")}</p></div>
            <div className="rounded-xl border bg-slate-50 p-3"><p className="text-xs text-slate-500">{dt("متبرعون جدد في الفترة")}</p><p className="text-2xl font-bold tabular-nums text-slate-900">{data.totals.newDonors}</p><p className="mt-1 text-xs text-slate-500">{dt("لم يسبق لهم اشتراك مدفوع")}</p></div>
            <div className="rounded-xl border bg-slate-50 p-3"><p className="text-xs text-slate-500">{dt("قيمتها الشهرية")}</p><p className="text-2xl font-bold tabular-nums text-slate-900">{usd(data.totals.monthlyUSD)}</p><p className="mt-1 text-xs text-slate-500">{dt("ألغي منها")} {data.totals.cancelledSince} · {dt("بانتظار أول دفعة")} {data.totals.awaitingFirstPayment}</p></div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2" role="tablist" aria-label={dt("المقياس")}>
            {METRICS.map((item) => (
              <button key={item.key} type="button" role="tab" aria-selected={metric === item.key} onClick={() => setMetric(item.key)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${metric === item.key ? "border-brand bg-brand text-white" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>{dt(item.label)}</button>
            ))}
          </div>
          <div className="mt-3 h-56 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 11 }} allowDecimals={false} width={40} />
                <Tooltip formatter={(value) => [metric === "monthlyUSD" ? usd(Number(value)) : String(value), dt(METRICS.find((item) => item.key === metric)!.label)]} />
                <Bar dataKey="value" fill="#234a60" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <details className="mt-3 rounded-xl border bg-white">
            <summary className="cursor-pointer list-none p-3 text-xs font-semibold text-slate-700">{dt("جدول الأشهر")}</summary>
            <div className="overflow-x-auto border-t">
              <table className="w-full min-w-[560px] text-start text-xs">
                <thead className="bg-slate-50 text-slate-500"><tr>{["الشهر", "اشتراكات جديدة", "متبرعون جدد", "قيمتها الشهرية", "أُنشئ (كل الطلبات)", "بانتظار أول دفعة", "ألغي لاحقًا"].map((heading) => <th key={heading} className="px-3 py-2 font-semibold">{dt(heading)}</th>)}</tr></thead>
                <tbody>
                  {[...rows].reverse().map((row) => (
                    <tr key={row.month} className="border-t tabular-nums">
                      <td className="px-3 py-2 font-semibold text-slate-800">{monthLabel(row.month, "long")}</td><td className="px-3 py-2">{row.activated}</td><td className="px-3 py-2">{row.newDonors}</td>
                      <td className="px-3 py-2">{usd(row.monthlyUSD)}</td><td className="px-3 py-2">{row.created}</td><td className="px-3 py-2">{row.awaitingFirstPayment}</td><td className="px-3 py-2">{row.cancelledSince}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {data.truncated ? <p className="mt-2 text-xs text-amber-700">{dt("النتائج مقطوعة عند الحد الأقصى؛ قلّل عدد الأشهر.")}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
