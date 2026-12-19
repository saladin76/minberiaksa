"use client";

import { useCallback, useEffect, useState } from "react";
import { dt } from "@/lib/dashboard/i18n";

/**
 * The donor-scoped half of the "security" page's gateway-pinning tool
 * (`app/(dashboard)/dashboard/payments/routing/DonorGatewayOverrides.tsx`  same API,
 * same rules), embedded directly on a donor's own file so the team doesn't
 * need to leave the profile and search for the donor again there.
 *
 * Owner, 2026-12-11: "عاوز يتضاف في صفحة المتبرع خيار تحويل المتبرع الي بنك
 * البركة او زراعات زي ما موجوده في صفحة الامان"  this is that, scoped to
 * one donor. The country-wide rules and the full change log stay on the
 * security page; this only ever touches `scope: "DONOR"` for `userId`.
 */

type Gateway = "PAYFOR" | "ALBARAKA";
type Choice = Gateway | "AUTO";
type Override = { userId: string; gateway: Gateway; reason: string; setBy: string; setAt: string };

const API = "/api/admin/donor-gateway-override";
const label = (c: Choice) => (c === "PAYFOR" ? "PayFor (Ziraat Katılım)" : c === "ALBARAKA" ? "Albaraka" : dt("تلقائي"));

export function DonorGatewayOverride({ userId }: { userId: string }) {
  const [current, setCurrent] = useState<Override | null | undefined>(undefined); // undefined = loading
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState<Choice>("PAYFOR");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetch(API, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error();
      const data = (await r.json()) as { overrides: Override[] };
      setCurrent(data.overrides.find((o) => o.userId === userId) ?? null);
    } catch {
      setCurrent(null);
      setError(dt("تعذر تحميل حالة بوابة الدفع"));
    }
  }, [userId]);
  useEffect(() => { void load(); }, [load]);

  const save = async (gateway: Choice, reasonText: string) => {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ scope: "DONOR", userId, gateway, reason: reasonText }),
      });
      if (!r.ok) throw new Error();
      setNotice(dt("تم الحفظ. يسري على أول تبرع جديد بالبطاقة."));
      setEditing(false);
      setReason("");
      await load();
    } catch {
      setError(dt("تعذر حفظ التحويل"));
    } finally {
      setBusy(false);
    }
  };

  const cancelOverride = async () => {
    const why = window.prompt(dt("سبب إلغاء التحويل"));
    if (why && why.trim().length >= 3) await save("AUTO", why.trim());
  };

  if (current === undefined) return null; // quiet while loading; this is a secondary panel

  return (
    <section className="rounded-lg border border-border bg-card p-4" data-donor-gateway-override>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold">{dt("بوابة الدفع لهذا المتبرع")}</h2>
        {!editing && (
          <button
            type="button"
            onClick={() => { setChoice(current?.gateway === "ALBARAKA" ? "PAYFOR" : "ALBARAKA"); setEditing(true); }}
            className="min-h-8 rounded-lg border px-3 text-xs font-semibold hover:bg-muted"
          >
            {current ? dt("تغيير") : dt("تحويل البوابة")}
          </button>
        )}
      </div>
      <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
        {dt("يسري على التبرعات الجديدة لمرة واحدة بالبطاقة فقط. البطاقات المحفوظة والاشتراكات الشهرية تبقى على بوابتها. عند الدفع عبر PayFor يرى المتبرع المبلغ المعادل بالليرة التركية.")}
      </p>

      {current ? (
        <p className="mt-2 text-sm">
          {dt("محوَّل إلى")} <b>{label(current.gateway)}</b>
          <span className="ms-1 text-xs text-muted-foreground">
            · {dt("السبب")}: {current.reason} · {current.setBy}
          </span>
        </p>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">{dt("على البوابة التلقائية (لا يوجد تحويل خاص بهذا المتبرع)")}</p>
      )}

      {editing && (
        <div className="mt-3 rounded-lg border border-slate-300 bg-slate-50 p-3">
          <div className="flex flex-wrap gap-3">
            {(["PAYFOR", "ALBARAKA", "AUTO"] as const).map((c) => (
              <label key={c} className="flex items-center gap-1 text-sm">
                <input type="radio" name="donor-gateway-single" checked={choice === c} onChange={() => setChoice(c)} />
                {label(c)}
              </label>
            ))}
          </div>
          <input
            className="mt-2 w-full rounded-lg border p-2 text-sm"
            placeholder={dt("سبب التحويل (إلزامي)")}
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={busy || reason.trim().length < 3}
              onClick={() => void save(choice, reason.trim())}
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-40"
            >
              {dt("حفظ")}
            </button>
            <button type="button" onClick={() => { setEditing(false); setReason(""); }} className="rounded-lg border px-3 py-1.5 text-sm">
              {dt("إلغاء")}
            </button>
          </div>
        </div>
      )}

      {!editing && current && (
        <button type="button" disabled={busy} onClick={() => void cancelOverride()} className="mt-2 rounded-lg border px-3 py-1 text-xs">
          {dt("إرجاع للبوابة التلقائية")}
        </button>
      )}

      {error && <p className="mt-2 text-sm text-red-700" role="alert">{error}</p>}
      {notice && <p className="mt-2 text-sm text-emerald-700">{notice}</p>}
    </section>
  );
}
