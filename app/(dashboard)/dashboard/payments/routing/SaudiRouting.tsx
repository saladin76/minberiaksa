"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import { toast } from "react-hot-toast";
import { Switch } from "@/components/ui/switch";
import { Loader2 } from "lucide-react";
import { dt } from "@/lib/dashboard/i18n";
import { SaudiPayforReport } from "./SaudiPayforReport";

/**
 * Route new Saudi card attempts to PayFor.
 *
 * Moved here from the gateway settings page, which is about *which gateways exist
 * and how they behave*. This is about *who goes where*, which is what this section
 * is for — and it sits beside the per-donor and per-country overrides it interacts
 * with, so the whole routing picture is on one page.
 *
 * It reads its own settings rather than taking them from a parent, because the rule
 * it depends on lives elsewhere: PayFor being switched off globally makes this
 * meaningless, so the toggle is disabled and says so instead of silently doing
 * nothing.
 */
export function SaudiRouting() {
  const [enabled, setEnabled] = useState(false);
  const [payforEnabled, setPayforEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    axios
      .get<{ payforEnabled?: boolean; payforSaudiRoutingEnabled?: boolean }>("/api/global-settings", { timeout: 20000 })
      .then((res) => {
        if (cancelled) return;
        setPayforEnabled(res.data?.payforEnabled !== false);
        setEnabled(res.data?.payforSaudiRoutingEnabled === true);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggle = async (next: boolean) => {
    if (loading || loadError || saving || !payforEnabled) return;
    /* Where donors' money goes: never changed on a single click. The reason is
       stored with the change so the next person can see why. */
    const reason = window.prompt(
      dt("تنبيه: أنت على وشك تغيير مسار الدفع الفعلي لجميع التبرعات الجديدة.\n\n{0}\n\nاكتب سبب التغيير (اختياري) ثم اضغط «موافق» للتأكيد، أو «إلغاء» للتراجع.", [
        dt("توجيه محاولات البطاقة الجديدة لمرة واحدة من السعودية إلى PayFor 3D."),
      ]),
      "",
    );
    if (reason === null) return;
    setSaving(true);
    try {
      const response = await axios.put("/api/global-settings", { payforSaudiRoutingEnabled: next, reason });
      setEnabled(response.data?.payforSaudiRoutingEnabled === true);
      toast.success(dt("تم حفظ الإعداد"));
    } catch {
      toast.error(dt("تعذّر حفظ الإعداد"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-semibold text-gray-900">{dt("توجيه المتبرعين من السعودية إلى PayFor")}</h2>
          <p className="mt-2 text-sm leading-7 text-slate-600">
            {dt("للمحاولات الجديدة لمرة واحدة بالبطاقة: يكفي بلد IP سعودي أو رقم هاتف سعودي صحيح. تبقى الاشتراكات وPayPal والتحويل البنكي على مساراتها الحالية. تعطيل PayFor العام يمنع بدء عمليات جديدة عليه.")}
          </p>
          {!loading && !payforEnabled ? (
            <p role="status" className="mt-2 text-sm font-medium text-amber-800">
              {dt("PayFor متوقف عامًا، فلا أثر لهذا الإعداد حتى يُعاد تفعيله من صفحة الإعدادات.")}
            </p>
          ) : null}
          {loadError ? (
            <p role="alert" className="mt-2 text-sm font-medium text-rose-700">
              {dt("تعذّر تحميل الإعداد")}
            </p>
          ) : null}
        </div>
        {loading ? (
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-slate-400" aria-hidden />
        ) : (
          <Switch
            aria-label={dt("توجيه المتبرعين من السعودية إلى PayFor")}
            checked={enabled}
            disabled={saving || loadError || !payforEnabled}
            onCheckedChange={handleToggle}
          />
        )}
      </div>
      <SaudiPayforReport />
    </section>
  );
}
