"use client";
import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { dt, dashIntl } from "@/lib/dashboard/i18n";

/**
 * What the Saudi → PayFor routing actually did, over the last 72 hours.
 *
 * It used to sit under a toggle labelled "route Saudi donors to PayFor" and
 * read as that toggle's results. The toggle was dead — a migration on
 * 2026-11-17 moved the setting into the country rules and the router has
 * ignored it ever since — so the numbers were never its own. They belong to
 * whatever rule is routing Saudi donors today, which is the country rule
 * above, and the copy says so now.
 *
 * Rewritten from a single 2,000-character JSX line (2026-12-21). Same data,
 * same endpoint; it can be read and changed now.
 */

type Totals = {
  attempts: number;
  donors: number;
  paid: number;
  paidUSD: number;
  failed: number;
  pending: number;
  newRouting: number;
  unpricedPaid: number;
};
type Report = {
  totals: Totals;
  reasons: { _id: string; attempts: number; paid: number }[];
  declines: { _id: string; count: number }[];
};

const reasonLabel = (id: string) =>
  id === "SA_IP" ? dt("بلد عنوان IP") : id === "SA_PHONE" ? dt("بلد الهاتف") : dt("عنوان IP والهاتف");

export function SaudiPayforReport() {
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  /* Separate from `busy`: the first load has nothing to show yet and gets a
     skeleton, while a refresh keeps the numbers on screen. Showing an empty
     state during the first fetch is how this page told the owner there were no
     routed donations when there were nine. */
  const [loadedOnce, setLoadedOnce] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    setBusy(true);
    setError(false);
    try {
      const response = await fetch("/api/admin/payments/routing-report?hours=72", { cache: "no-store", signal });
      if (!response.ok) throw new Error("ROUTING_REPORT_FAILED");
      const json = (await response.json()) as Report;
      if (!signal?.aborted) setData(json);
    } catch {
      if (!signal?.aborted) setError(true);
    } finally {
      if (!signal?.aborted) {
        setBusy(false);
        setLoadedOnce(true);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const money = (value: number) =>
    new Intl.NumberFormat("en", { style: "currency", currency: "USD" }).format(value);
  const count = (value: number) => value.toLocaleString(dashIntl("ar"));

  const tiles: Array<{ label: string; value: string; tone?: string }> = data
    ? [
        { label: dt("المحاولات"), value: count(data.totals.attempts) },
        { label: dt("المتبرعون"), value: count(data.totals.donors) },
        { label: dt("مدفوعات مؤكدة"), value: count(data.totals.paid), tone: "text-emerald-700" },
        { label: dt("إيراد مؤكد بالدولار"), value: money(data.totals.paidUSD), tone: "text-emerald-700" },
        { label: dt("فشل"), value: count(data.totals.failed), tone: data.totals.failed ? "text-red-700" : "" },
        { label: dt("قيد التأكيد"), value: count(data.totals.pending) },
      ]
    : [];

  return (
    <section className="space-y-3 rounded-xl border bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-bold">{dt("نتائج توجيه السعودية إلى PayFor — آخر 72 ساعة")}</h3>
          <p className="mt-1 text-xs leading-6 text-slate-600">
            {dt("نتائج قاعدة توجيه السعودية الموجودة أعلاه، مهما كان مصدرها. تشمل المحاولات الجديدة لمرة واحدة بالبطاقة فقط؛ الحالات غير المؤكدة لا تُحسب إيرادًا، والعمليات التاريخية لا تُنسب إليها.")}
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void load()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-sm disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {dt("تحديث")}
        </button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-rose-700">
          {dt("تعذّر تحميل تقرير التوجيه")}
        </p>
      )}

      {!loadedOnce && !error && <div className="h-28 animate-pulse rounded-xl bg-slate-100" />}

      {data && data.totals.attempts === 0 && (
        <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
          {dt("لا توجد محاولات في آخر 72 ساعة. إما أن قاعدة التوجيه متوقفة، أو لم يتبرع أحد من السعودية بالبطاقة في هذه المدة.")}
        </p>
      )}

      {data && data.totals.attempts > 0 && (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {tiles.map((tile) => (
              <div key={tile.label} className="rounded-xl bg-slate-50 p-3">
                <dt className="text-xs text-slate-500">{tile.label}</dt>
                <dd className={`mt-1 text-lg font-bold tabular-nums ${tile.tone ?? ""}`} dir="ltr">{tile.value}</dd>
              </div>
            ))}
          </dl>

          {/* Only worth a line when it disagrees with the attempt count: a matched
              attempt that did not change gateway was already heading to PayFor. */}
          {data.totals.newRouting !== data.totals.attempts && (
            <p className="text-xs text-slate-600">
              {dt("منها {0} غيّرت بوابتها فعلاً؛ الباقي كان متجهًا إلى PayFor على أي حال.", [count(data.totals.newRouting)])}
            </p>
          )}

          {data.totals.unpricedPaid > 0 && (
            <p role="status" className="rounded-lg bg-amber-50 p-2.5 text-sm text-amber-900">
              {dt("توجد مدفوعات مؤكدة ينقصها تقييم بالدولار؛ لم تُضف إلى الإيراد المعروض.")}
            </p>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[320px] text-start text-sm">
              <thead>
                <tr className="border-b text-xs text-slate-500">
                  <th className="p-2 text-start font-medium">{dt("سبب التوجيه")}</th>
                  <th className="p-2 text-start font-medium">{dt("المحاولات")}</th>
                  <th className="p-2 text-start font-medium">{dt("مدفوعات مؤكدة")}</th>
                </tr>
              </thead>
              <tbody>
                {data.reasons.map((row) => (
                  <tr key={row._id} className="border-b last:border-0">
                    <td className="p-2">{reasonLabel(row._id)}</td>
                    <td className="p-2 tabular-nums">{count(row.attempts)}</td>
                    <td className="p-2 tabular-nums">{count(row.paid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {data.declines.length > 0 && (
            <p className="text-xs text-slate-600">
              {dt("أكواد الرفض")}: {data.declines.map((row) => `${row._id}: ${row.count}`).join(" · ")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
