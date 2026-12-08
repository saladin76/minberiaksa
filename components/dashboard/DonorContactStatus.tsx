"use client";
import { useEffect, useState } from "react";
import { dt } from "@/lib/dashboard/i18n";
import type { MessageReason } from "@/lib/dashboard/donor-file-messages";
import { REASON_LABEL, fileDate } from "@/components/dashboard/donor-file/message-labels";

type Recent = { state: "ok" | "partial" | "blocked" | "unknown"; arrived: number; failed: number; skipped: number; reason: MessageReason | null };
type Status = {
  doNotContact: boolean;
  whatsapp: { recent?: Recent; hasPhone: boolean; stopped: boolean; at: string | null; undeliverable: number };
  email: { recent?: Recent; hasEmail: boolean; suppressed: string | null; optedOut: boolean };
};
const EMAIL_REASON: Record<string, string> = { UNSUBSCRIBE: "ألغى الاشتراك", HARD_BOUNCE: "بريد مرتجع (لا يصل)", COMPLAINT: "أبلغ عن رسالة كمزعجة" };

/** What the donor decided, per channel, from the markers the senders enforce (owner, 2026-11-20). */
export default function DonorContactStatus({ userId }: { userId: string }) {
  const [s, setS] = useState<Status | null>(null);
  useEffect(() => {
    let active = true;
    fetch(`/api/users/${userId}/contact-status`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null)).then((d) => { if (active && d) setS(d as Status); }).catch(() => undefined);
    return () => { active = false; };
  }, [userId]);
  if (!s) return null;
  const line = (ok: boolean, label: string, text: string) => (
    <div className="flex items-start justify-between gap-3 py-1 text-xs"><span className="shrink-0 text-muted-foreground">{label}</span><span className={ok ? "text-end text-emerald-700" : "text-end font-semibold text-red-700"}>{ok ? "✓ " : "⛔ "}{text}</span></div>
  );
  // What the donor decided comes first; after that, whether recent messages actually arrived.
  const health = (r: Status["whatsapp"]["recent"]) => !r || r.state === "ok" || r.state === "unknown" ? null
    : (r.state === "blocked" ? dt("آخر الرسائل لم تصل ({0})", [r.failed]) : dt("بعض الرسائل لا تصل ({0} من {1})", [r.failed, r.failed + r.arrived]))
      + (r.reason ? ` — ${REASON_LABEL[r.reason]}` : "");
  const waHealth = health(s.whatsapp.recent), emHealth = health(s.email.recent);
  const wa = !s.whatsapp.hasPhone ? dt("لا رقم هاتف") : s.whatsapp.stopped ? dt("أوقف الرسائل التسويقية") + (s.whatsapp.at ? ` (${fileDate(s.whatsapp.at)})` : "") : s.whatsapp.undeliverable > 0 ? dt("الرقم لا يستقبل واتساب ({0} محاولة فاشلة)", [s.whatsapp.undeliverable]) : waHealth ?? dt("يستقبل");
  const em = !s.email.hasEmail ? dt("لا بريد") : s.email.suppressed ? dt(EMAIL_REASON[s.email.suppressed] ?? "موقوف") : emHealth ?? dt("يستقبل");
  return (
    <section className="rounded-md border border-border bg-muted/30 p-3" data-contact-status>
      <h3 className="mb-1 text-xs font-semibold">{dt("حالة التواصل")}</h3>
      {s.doNotContact ? <p className="mb-1 rounded bg-red-50 px-2 py-1 text-sm font-semibold text-red-700">⛔ {dt("طلب المتبرع عدم التواصل نهائياً")}</p> : null}
      {line(s.whatsapp.hasPhone && !s.whatsapp.stopped && s.whatsapp.undeliverable === 0 && !waHealth, dt("واتساب"), wa)}
      {line(s.email.hasEmail && !s.email.suppressed && !emHealth, dt("البريد"), em)}
      <p className="mt-1 text-xs text-slate-500">{dt("الرسائل الخدمية (الإيصالات والشهادات) تصل رغم إيقاف التسويق، إلا عند طلب عدم التواصل.")}</p>
    </section>
  );
}
