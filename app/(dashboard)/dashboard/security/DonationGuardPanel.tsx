"use client";
import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { toast } from "react-hot-toast";
import { Eye, EyeOff, Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dt, dashIntl } from "@/lib/dashboard/i18n";

/**
 * The donation guard: what it has seen, and whether it is allowed to act.
 *
 * The guard shipped able to enforce but set to MONITOR, which means that until
 * somebody comes here and says so, it watches an attack and does nothing. That
 * is the single most important thing this page has to make obvious, so the mode
 * is the first thing on it and MONITOR says plainly that nobody is being
 * stopped.
 *
 * Cases are identified by a hashed key and nothing else — on purpose. Releasing
 * one is a decision about an abuse pattern, not about a named person, and there
 * is no donor identity stored here to leak.
 */

type Mode = "OFF" | "MONITOR" | "ENFORCE";
type Case = {
  key: string;
  keyType: string | null;
  phase: string | null;
  known: boolean;
  monitorOnly: boolean;
  lastUnpaid: number | null;
  updatedAt: string | null;
  cooldownUntil: string | null;
};
type Overview = {
  settings: { mode: Mode; stage1: number; stage2: number; windowMinutes: number; cooldownMinutes: number; probationHours: number; knownDonorMultiplier: number };
  enforcementAvailable: boolean;
  openCases: Record<string, number>;
  cases: Case[];
  cardAttemptsLast24h: number;
  turnstile?: {
    measured: boolean;
    days: number;
    total: number;
    sources: number;
    byReason: { missing_token: number; invalid_token: number };
    byCountry: { country: string | null; n: number }[];
  };
  recentEvents: Array<{ at: string; keyType?: string; key?: string; transition?: string; known?: boolean }>;
};

const API = "/api/admin/site-security/donation-guard";

const MODES: Array<{ value: Mode; icon: typeof ShieldCheck; title: string; body: string; tone: string }> = [
  {
    value: "ENFORCE",
    icon: ShieldCheck,
    get title() { return dt("يحمي"); },
    get body() { return dt("يرصد ويرفض فعلاً. المحاولات المتكررة الفاشلة تتجمّد ثم تُحظر. ده الوضع اللي كان هيوقف هجوم ١٩ ديسمبر."); },
    tone: "border-emerald-400 bg-emerald-50",
  },
  {
    value: "MONITOR",
    icon: Eye,
    get title() { return dt("يراقب فقط"); },
    get body() { return dt("يسجّل كل حاجة ولا يرفض أي تبرع. مفيد لتجربة القواعد قبل تفعيلها — لكن في الهجوم بيتفرّج ولا يمنع."); },
    tone: "border-amber-400 bg-amber-50",
  },
  {
    value: "OFF",
    icon: EyeOff,
    get title() { return dt("متوقف"); },
    get body() { return dt("لا يرصد ولا يسجّل. مفيش حماية ولا سجل تقدر ترجع له بعدين."); },
    tone: "border-slate-300 bg-slate-50",
  },
];

const phaseLabel = (phase: string | null) =>
  phase === "BLOCKED" ? dt("محظور") : phase === "COOLDOWN" ? dt("مجمَّد مؤقتاً") : (phase ?? "—");
const keyTypeLabel = (type: string | null) =>
  type === "ip" ? dt("عنوان IP") : type === "device" ? dt("جهاز") : type === "email" ? dt("بريد") : type === "phone" ? dt("هاتف") : (type ?? "—");

export default function DonationGuardPanel({ onChanged }: { onChanged?: () => void }) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [showEvents, setShowEvents] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const { data: overview } = await axios.get<Overview>(API, { timeout: 20000 });
      setData(overview);
    } catch {
      setError(dt("تعذر تحميل حالة حارس التبرعات"));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const setMode = async (mode: Mode) => {
    if (busy || !data) return;
    if (mode !== "ENFORCE" && data.settings.mode === "ENFORCE") {
      const warning = mode === "OFF"
        ? dt("إيقاف الحارس يعني مفيش حماية ولا تسجيل. متأكد؟")
        : dt("الرجوع للمراقبة يعني إنه هيسجّل ولا يرفض أي محاولة. متأكد؟");
      if (!window.confirm(warning)) return;
    }
    setBusy("mode");
    try {
      await axios.post(API, { action: "mode", mode }, { timeout: 15000 });
      toast.success(dt("تم تغيير الوضع. يسري خلال ثوانٍ."));
      /* The reload is trustworthy because the admin endpoint reads the settings
         uncached; a cached read is a coin toss between the two workers right
         after a change, and this screen must never claim the site is protected
         when it is not. */
      await load();
      onChanged?.();
    } catch {
      toast.error(dt("تعذر تغيير الوضع"));
    } finally {
      setBusy("");
    }
  };

  const release = async (key: string) => {
    if (busy) return;
    if (!window.confirm(dt("فك التجميد عن هذه الحالة؟ هيقدر يتبرع تاني فوراً، ولو رجع يفشل هيتمسك خلال دقائق."))) return;
    setBusy(key);
    try {
      await axios.post(API, { action: "release", key }, { timeout: 15000 });
      toast.success(dt("تم فك التجميد"));
      await load();
      onChanged?.();
    } catch (e) {
      toast.error(
        axios.isAxiosError(e) && e.response?.data?.error === "KEY_NOT_FOUND"
          ? dt("الحالة لم تعد موجودة")
          : dt("تعذر فك التجميد"),
      );
    } finally {
      setBusy("");
    }
  };

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
        {error}{" "}
        <button type="button" className="underline" onClick={() => void load()}>{dt("إعادة المحاولة")}</button>
      </div>
    );
  }
  if (!data) return <div className="h-64 animate-pulse rounded-xl bg-slate-100" />;

  const mode = data.settings.mode;
  const blocked = data.openCases.BLOCKED ?? 0;
  const cooldown = data.openCases.COOLDOWN ?? 0;

  return (
    <div className="space-y-5">
      {mode !== "ENFORCE" && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4" role="status">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <p className="text-sm leading-7 text-amber-900">
            {mode === "MONITOR"
              ? dt("الحارس بيراقب ولا يرفض. لو حصل هجوم دلوقتي هيسجّله ومش هيوقفه. شغّل «يحمي» لتفعيل الرفض.")
              : dt("الحارس متوقف تماماً: مفيش حماية ومفيش سجل.")}
          </p>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        {MODES.map((option) => {
          const Icon = option.icon;
          const active = mode === option.value;
          return (
            <button
              key={option.value}
              type="button"
              disabled={Boolean(busy)}
              onClick={() => void setMode(option.value)}
              aria-pressed={active}
              className={`rounded-xl border p-4 text-start transition disabled:opacity-60 ${active ? `${option.tone} ring-2 ring-slate-900/10` : "border-slate-200 bg-white hover:border-slate-300"}`}
            >
              <span className="flex items-center gap-2">
                <Icon className="h-4.5 w-4.5" />
                <span className="font-bold">{option.title}</span>
                {active && <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white">{dt("الحالي")}</span>}
              </span>
              <span className="mt-2 block text-xs leading-6 text-slate-600">{option.body}</span>
            </button>
          );
        })}
      </div>

      {/* Turnstile stands in front of this guard, and the question asked of it
          is whether it stops bots or donors. One refusal count cannot answer
          that; the count of distinct sources beside it can. Many refusals from
          few sources is the check working. */}
      {data.turnstile && (
        <div className="rounded-xl border bg-white p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs text-slate-500">{dt("رفض تحقق كلاود فلير — آخر {0} أيام", [data.turnstile.days])}</span>
            <span className="text-xs text-slate-500">
              {dt("توكن ناقص")}: <b className="tabular-nums">{data.turnstile.byReason.missing_token.toLocaleString(dashIntl("ar"))}</b>
              {" · "}
              {dt("توكن مرفوض")}: <b className="tabular-nums">{data.turnstile.byReason.invalid_token.toLocaleString(dashIntl("ar"))}</b>
            </span>
          </div>
          {data.turnstile.measured ? (
            <>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-6 gap-y-1">
                <span className="text-2xl font-bold tabular-nums">{data.turnstile.total.toLocaleString(dashIntl("ar"))}</span>
                <span className="text-sm text-slate-600">
                  {dt("من")} <b className="tabular-nums">{data.turnstile.sources.toLocaleString(dashIntl("ar"))}</b> {dt("مصدر مختلف")}
                </span>
                {data.turnstile.byCountry.length > 0 && (
                  <span className="text-xs text-slate-500">
                    {data.turnstile.byCountry.slice(0, 4).map((row) => `${row.country ?? dt("غير معروف")} ${row.n}`).join(" · ")}
                  </span>
                )}
              </div>
              <p className="mt-2 text-xs text-slate-500">
                {dt("عدد كبير من مصادر قليلة يعني أن التحقق يوقف روبوتاً. عدد صغير من مصادر كثيرة يعني أنه يمنع متبرعين حقيقيين.")}
              </p>
            </>
          ) : (
            /* Not zero: a zero here would read as "nobody was refused", which
               is the opposite of what an unread count means. */
            <p className="mt-1 text-sm text-amber-800">{dt("تعذّرت قراءة العدد الآن. أعد المحاولة بعد قليل.")}</p>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: dt("محاولات بطاقة آخر ٢٤ ساعة"), value: data.cardAttemptsLast24h, tone: "" },
          { label: dt("حالات محظورة مفتوحة"), value: blocked, tone: blocked ? "text-red-700" : "" },
          { label: dt("حالات مجمَّدة مؤقتاً"), value: cooldown, tone: cooldown ? "text-amber-700" : "" },
        ].map((tile) => (
          <div key={tile.label} className="rounded-xl border bg-white p-4">
            <div className="text-xs text-slate-500">{tile.label}</div>
            <div className={`mt-1 text-2xl font-bold tabular-nums ${tile.tone}`}>{tile.value.toLocaleString(dashIntl("ar"))}</div>
          </div>
        ))}
      </div>

      <p className="text-xs leading-6 text-slate-500">
        {dt("القاعدة الحالية: {0} محاولة فاشلة خلال {1} دقيقة تؤدي لتجميد {2} دقائق، وتكرارها يؤدي للحظر. المتبرع المعروف عنده ضعف السماح، والمتبرع السابق الناجح مستثنى.", [
          String(data.settings.stage1), String(data.settings.windowMinutes), String(data.settings.cooldownMinutes),
        ])}
      </p>

      <section className="rounded-xl border bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b p-4">
          <h3 className="font-bold">{dt("الحالات المفتوحة")}</h3>
          <Button type="button" size="sm" variant="outline" onClick={() => void load()} disabled={Boolean(busy)}>
            {dt("تحديث")}
          </Button>
        </div>
        {data.cases.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">{dt("لا توجد حالات مفتوحة. ده الوضع الطبيعي.")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b text-xs text-slate-500">
                  {[dt("النوع"), dt("المفتاح"), dt("الحالة"), dt("محاولات فاشلة"), dt("آخر تحديث"), dt("الإجراء")].map((label) => (
                    <th key={label} className="p-3 text-start font-medium">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.cases.map((row) => (
                  <tr key={row.key} className="border-b last:border-0">
                    <td className="p-3">
                      {keyTypeLabel(row.keyType)}
                      {row.known && <span className="ms-1 rounded-full bg-sky-100 px-2 py-0.5 text-[11px] text-sky-800">{dt("معروف")}</span>}
                    </td>
                    <td className="p-3 font-mono text-xs" dir="ltr">{row.key}</td>
                    <td className="p-3">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${row.phase === "BLOCKED" ? "bg-red-600 text-white" : "bg-amber-100 text-amber-900"}`}>
                        {phaseLabel(row.phase)}
                      </span>
                      {row.monitorOnly && <span className="ms-1 text-[11px] text-slate-500">{dt("(مراقبة فقط)")}</span>}
                    </td>
                    <td className="p-3 tabular-nums">{row.lastUnpaid ?? "—"}</td>
                    <td className="p-3 text-xs text-slate-600">
                      {row.updatedAt ? new Date(row.updatedAt).toLocaleString(dashIntl("ar"), { timeZone: "Europe/Istanbul" }) : "—"}
                    </td>
                    <td className="p-3">
                      <Button type="button" size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void release(row.key)}>
                        {busy === row.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : dt("فك التجميد")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-xl border bg-white p-4">
        <button type="button" className="text-sm font-bold" onClick={() => setShowEvents((v) => !v)} aria-expanded={showEvents}>
          {showEvents ? dt("إخفاء آخر الأحداث") : dt("عرض آخر الأحداث ({0})", [String(data.recentEvents.length)])}
        </button>
        {showEvents && (
          data.recentEvents.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">{dt("لا توجد أحداث بعد")}</p>
          ) : (
            <ul className="mt-3 space-y-1 text-xs text-slate-700">
              {data.recentEvents.map((event, i) => (
                <li key={i} dir="auto">
                  {new Date(event.at).toLocaleString(dashIntl("ar"), { timeZone: "Europe/Istanbul" })} · {keyTypeLabel(event.keyType ?? null)} · <span className="font-mono" dir="ltr">{event.key}</span> · {event.transition}
                </li>
              ))}
            </ul>
          )
        )}
      </section>
    </div>
  );
}
