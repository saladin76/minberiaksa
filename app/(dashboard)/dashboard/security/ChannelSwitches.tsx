"use client";
import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { toast } from "react-hot-toast";
import { Banknote, CreditCard, Landmark, Loader2, Repeat, UserCheck, Wallet } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { dt, dashIntl } from "@/lib/dashboard/i18n";

/**
 * A switch per donation channel.
 *
 * The emergency switch above stops everything at once; this is where one channel
 * is closed and the rest left open. Each row says exactly what closing it does
 * and what it does not, because an admin reaching for one of these is usually
 * reacting to something and has no time to go and read the code.
 *
 * Closing asks for a reason. It costs donations, so it should take a sentence of
 * thought, and the next person to look deserves to know why the channel is shut.
 */

type Key = "recurringDonations" | "guestCardDonations" | "bankTransfer" | "paypal";
type State = { enabled: boolean; changedAt: string | null; changedBy: string | null; reason: string | null };
type Switches = Record<Key, State>;

const API = "/api/admin/site-security/feature-switches";

const ROWS: Array<{
  key: Key;
  icon: typeof Repeat;
  title: string;
  open: string;
  closed: string;
}> = [
  {
    key: "recurringDonations",
    icon: Repeat,
    get title() { return dt("التبرع الدوري الجديد"); },
    get open() { return dt("المتبرع يقدر يبدأ تبرعاً يومياً أو أسبوعياً أو شهرياً أو خطة رمضان."); },
    get closed() { return dt("عند الإيقاف: لا تُنشأ أي خطة جديدة على أي بوابة. التبرعات الدورية القائمة تكمل خصمها عادي، والتبرع لمرة واحدة يفضل شغال."); },
  },
  {
    key: "guestCardDonations",
    icon: UserCheck,
    get title() { return dt("التبرع بالبطاقة بدون تسجيل دخول"); },
    get open() { return dt("الزائر يقدر يتبرع بالبطاقة من غير حساب، مع التحقق من الكابتشا."); },
    get closed() { return dt("عند الإيقاف: التبرع بالبطاقة يتطلب تسجيل الدخول. إجراء قوي جداً وقت الهجوم، لكنه يقلّل التبرعات بشكل ملحوظ — لا تتركه مقفولاً بعد انتهاء السبب."); },
  },
  {
    key: "bankTransfer",
    icon: Landmark,
    get title() { return dt("التحويل البنكي"); },
    get open() { return dt("المتبرع يقدر يختار التحويل البنكي ويسجّل تحويله."); },
    get closed() { return dt("عند الإيقاف: الخيار يُرفض على السيرفر. التحويلات اللي اتسجلت قبل كده تفضل كما هي."); },
  },
  {
    key: "paypal",
    icon: Wallet,
    get title() { return dt("الدفع عبر PayPal"); },
    get open() { return dt("المتبرع يقدر يدفع عبر PayPal."); },
    get closed() { return dt("عند الإيقاف: الخيار يُرفض على السيرفر. الدفعات الجارية عند PayPal تكمل وتُسجَّل."); },
  },
];

export default function ChannelSwitches({ onChanged }: { onChanged?: () => void }) {
  const [switches, setSwitches] = useState<Switches | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Key | "mode2d" | null>(null);
  /** The row whose reason is being typed, and the text so far. */
  const [asking, setAsking] = useState<Key | null>(null);
  const [reason, setReason] = useState("");
  /* The Albaraka 2D/3D default is not one of these switches: it lives in the
     site settings and the payment-settings page writes the same field. It is
     shown here because this is the page an admin opens when something is wrong
     with card payments, and sending them elsewhere for it helps nobody. */
  const [mode2d, setMode2d] = useState<"2D" | "3D" | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const [state, settings] = await Promise.all([
        axios.get<Switches>(API, { timeout: 15000 }),
        axios.get<{ albarakaDefaultVerificationMode?: "2D" | "3D" }>("/api/global-settings", { timeout: 15000 }).catch(() => null),
      ]);
      setSwitches(state.data);
      if (settings) setMode2d(settings.data?.albarakaDefaultVerificationMode === "2D" ? "2D" : "3D");
    } catch {
      setError(dt("تعذر تحميل مفاتيح التشغيل"));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const flip = async (key: Key, enabled: boolean, why: string) => {
    if (busy) return;
    setBusy(key);
    try {
      const { data } = await axios.post<Switches>(API, { key, enabled, reason: why }, { timeout: 15000 });
      setSwitches(data);
      setAsking(null);
      setReason("");
      toast.success(enabled ? dt("تم إعادة التشغيل. يسري خلال ثوانٍ.") : dt("تم الإيقاف. يسري خلال ثوانٍ."));
      onChanged?.();
    } catch (e) {
      toast.error(
        axios.isAxiosError(e) && e.response?.data?.error === "REASON_REQUIRED"
          ? dt("اكتب سبب الإيقاف أولاً")
          : dt("تعذر حفظ التغيير"),
      );
    } finally {
      setBusy(null);
    }
  };

  const flipMode2d = async (next: "2D" | "3D") => {
    if (busy) return;
    setBusy("mode2d");
    try {
      await axios.put("/api/global-settings", {
        albarakaDefaultVerificationMode: next,
        reason: dt("من صفحة الأمان"),
      }, { timeout: 15000 });
      setMode2d(next);
      toast.success(next === "2D" ? dt("أصبح الدفع المباشر (2D) هو الافتراضي لبنك البركة") : dt("أصبح التحقق البنكي (3D) هو الافتراضي لبنك البركة"));
    } catch {
      toast.error(dt("تعذر حفظ التغيير"));
    } finally {
      setBusy(null);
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
  if (!switches) return <div className="h-64 animate-pulse rounded-xl bg-slate-100" />;

  const closedCount = ROWS.filter((row) => !switches[row.key].enabled).length;

  return (
    <div className="space-y-4">
      <p className="text-sm leading-7 text-slate-600">
        {dt("كل قناة تبرع ولها مفتاح. الإيقاف هنا يُرفض على السيرفر نفسه في كل مسارات إنشاء التبرع، مش مجرد إخفاء من صفحة الدفع، فالبوت اللي بيكلّم الـ API مباشرة بيتوقف كمان.")}
      </p>

      {closedCount > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900" role="status">
          {dt("{0} قناة تبرع موقوفة حالياً.", [String(closedCount)])}
        </div>
      )}

      <div className="divide-y rounded-xl border bg-white">
        {ROWS.map((row) => {
          const state = switches[row.key];
          const Icon = row.icon;
          const working = busy === row.key;
          return (
            <div key={row.key} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${state.enabled ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
                    <Icon className="h-4.5 w-4.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold">{row.title}</h3>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${state.enabled ? "bg-emerald-100 text-emerald-800" : "bg-red-600 text-white"}`}>
                        {state.enabled ? dt("شغّال") : dt("موقوف")}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-6 text-slate-600">{state.enabled ? row.open : row.closed}</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {working && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
                  <Switch
                    checked={state.enabled}
                    disabled={Boolean(busy)}
                    aria-label={row.title}
                    onCheckedChange={(next) => {
                      if (next) void flip(row.key, true, "");
                      else { setAsking(row.key); setReason(""); }
                    }}
                  />
                </div>
              </div>

              {!state.enabled && state.changedAt && (
                <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs leading-6 text-red-900">
                  <div className="font-semibold">{state.reason || dt("بدون سبب مسجَّل")}</div>
                  <div className="text-red-700">
                    {state.changedBy ?? "—"} · {new Date(state.changedAt).toLocaleString(dashIntl("ar"), { timeZone: "Europe/Istanbul" })}
                  </div>
                </div>
              )}

              {asking === row.key && (
                <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3">
                  <p className="text-sm font-bold text-amber-900">{dt("إيقاف: {0}", [row.title])}</p>
                  <p className="mt-1 text-xs leading-6 text-amber-900">{row.closed}</p>
                  <Input
                    className="mt-2 h-9 text-sm"
                    value={reason}
                    maxLength={300}
                    autoFocus
                    placeholder={dt("سبب الإيقاف (إلزامي)")}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <div className="mt-2 flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={Boolean(busy) || reason.trim().length < 3}
                      onClick={() => void flip(row.key, false, reason.trim())}
                    >
                      {dt("تأكيد الإيقاف")}
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => { setAsking(null); setReason(""); }}>
                      {dt("إلغاء")}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* The Albaraka default — a different kind of control, kept visually apart. */}
        <div className="bg-slate-50/60 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                {mode2d === "2D" ? <CreditCard className="h-4.5 w-4.5" /> : <Banknote className="h-4.5 w-4.5" />}
              </span>
              <div className="min-w-0">
                <h3 className="font-bold">{dt("الدفع المباشر (2D) بدل التحقق البنكي (3D)")}</h3>
                <p className="mt-1 text-xs leading-6 text-slate-600">
                  {dt("يغيّر الافتراضي الظاهر للمتبرع في الدفع لمرة واحدة ببنك البركة فقط؛ يظل بإمكانه تغييره بنفسه. لا يؤثر على التبرعات الدورية ولا على PayFor. نفس الإعداد الموجود في صفحة إعدادات الدفع.")}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {busy === "mode2d" && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
              <Switch
                checked={mode2d === "2D"}
                disabled={Boolean(busy) || mode2d === null}
                aria-label={dt("الدفع المباشر (2D) بدل التحقق البنكي (3D)")}
                onCheckedChange={(next) => void flipMode2d(next ? "2D" : "3D")}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
