"use client";
import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { dt } from "@/lib/dashboard/i18n";

export default function DonorAccountInvitation({ userId }: { userId: string }) {
  const { data: session } = useSession();
  const [channel, setChannel] = useState("EMAIL"), [status, setStatus] = useState(""), [busy, setBusy] = useState(false), [member, setMember] = useState<boolean | null>(null);
  useEffect(() => {
    if (session?.user?.role !== "ADMIN") return;
    let active = true;
    const read = async () => {
      try {
        const response = await fetch(`/api/users/${userId}/account-invitation`, { cache: "no-store" });
        if (!response.ok) return;
        const data = await response.json();
        if (active) setMember(Boolean(data.member));
        const state = data.invitation?.status;
        if (active) setStatus(state === "ACTIVATED" ? dt("تم التفعيل") : state === "EXPIRED" ? dt("انتهت صلاحية الدعوة؛ يمكن إعادة الإرسال") : data.delivery?.status === "FAILED" || state === "FAILED" ? dt("تعذّر الإرسال") : ["DELIVERED", "READ"].includes(data.delivery?.status) ? dt("تم تسليم الدعوة") : state === "SENT" ? dt("أُرسلت الدعوة؛ لم يُؤكد التسليم بعد") : dt("لم يُدعَ"));
      } catch { if (active) setStatus(dt("تعذر تحديث حالة الدعوة")); }
    };
    void read();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void read(); }, 15_000);
    return () => { active = false; clearInterval(timer); };
  }, [userId, session?.user?.role]);
  if (session?.user?.role !== "ADMIN") return null;
  async function send() {
    setBusy(true);
    try {
      const response = await fetch(`/api/users/${userId}/account-invitation`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ channel }) });
      const result = await response.json();
      if (!response.ok) { setStatus(result.error === "RATE_LIMITED" ? dt("انتظر دقيقة قبل إعادة الإرسال") : dt("تعذّر إرسال الدعوة. راجع إعدادات الإرسال وبيانات المتبرع.")); return; }
      setStatus(dt("أُرسلت الدعوة؛ لم يُؤكد التسليم بعد"));
    } catch { setStatus(dt("تعذّر الإرسال")); }
    finally { setBusy(false); }
  }
  // A registered member already has an account: show that, never "create an account".
  if (member === null) return null;
  if (member) return <p className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">✓ {dt("عضو مسجّل: للمتبرع حساب مفعّل على الموقع.")}</p>;
  return <section className="rounded-md border border-border bg-muted/30 p-3" data-account-invitation>
    <h3 className="text-xs font-semibold">{dt("إنشاء حساب وإرسال دعوة الدخول")}</h3>
    <p className="my-1.5 text-xs text-muted-foreground">{dt("يتفعل الحساب بعد تحقق المتبرع من الكود. إذا كان لديه حساب، تصله دعوة للدخول إلى الحساب نفسه.")}</p>
    <div className="flex flex-wrap gap-2"><select aria-label={dt("قناة الدعوة")} disabled={busy} value={channel} onChange={e => setChannel(e.target.value)} className="min-h-9 rounded border bg-background px-2 text-xs"><option value="EMAIL">{dt("البريد الإلكتروني")}</option><option value="WHATSAPP">WhatsApp</option></select>
      <button type="button" disabled={busy} onClick={() => void send()} className="min-h-9 rounded bg-brand px-3 text-xs font-semibold text-white disabled:opacity-50">{busy ? dt("جارٍ الإرسال") : dt("إرسال / إعادة إرسال دعوة الدخول")}</button></div>
    <p role="status" className="mt-1.5 text-xs">{status}</p>
  </section>;
}
