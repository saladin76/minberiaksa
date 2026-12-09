"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plug, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { dashIntl, dt } from "@/lib/dashboard/i18n";

/**
 * Connects a Meta ad account so the reconciliation below has Meta's side to compare with.
 *
 * The connections API and the three-hourly sync existed, but no screen could create a Meta ads
 * connection, so the comparison never had platform data (found 2026-12-09: zero connections in
 * production). This is that screen, kept to what the sync needs: account id, a read token, the
 * pixel, and the app secret when the Meta app demands it. The token is sent once and never shown
 * again; the API returns only a masked preview.
 */
type Connection = {
  id: string;
  name: string;
  accountId: string | null;
  status: string;
  enabled: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  accessTokenMasked: string | null;
};

const API = "/api/admin/marketing-platform-connections";
const EMPTY = { name: "", accountId: "", accessToken: "", pixelId: "", appSecret: "" };

export default function MetaAdAccountsPanel({ canManage, onSynced }: { canManage: boolean; onSynced?: () => void }) {
  const [rows, setRows] = useState<Connection[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API}?platform=META&category=ADS`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setRows(json.connections as Connection[]);
    } catch (error) {
      setRows([]);
      setNote({ ok: false, text: dt("تعذر تحميل الحسابات الإعلانية: {0}", [error instanceof Error ? error.message : ""]) });
    }
  }, []);

  useEffect(() => {
    if (!canManage) return;
    void load();
    // The site's own pixel, so the field starts with the dataset the donations are actually sent to.
    fetch("/api/tracking/config").then((res) => res.json()).then((config) => {
      const pixel = typeof config?.facebookPixelId === "string" ? config.facebookPixelId : "";
      if (pixel) setForm((current) => (current.pixelId ? current : { ...current, pixelId: pixel }));
    }).catch(() => undefined);
  }, [canManage, load]);

  if (!canManage) return null;

  const post = async (key: string, url: string, body?: unknown) => {
    setBusy(key); setNote(null);
    try {
      const res = await fetch(url, { method: "POST", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      return json as { ok?: boolean; message?: string; results?: Array<{ error?: string | null }> };
    } catch (error) {
      setNote({ ok: false, text: error instanceof Error ? error.message : dt("تعذر تنفيذ الطلب.") });
      return null;
    } finally { setBusy(null); }
  };

  const sync = async (id: string) => {
    const json = await post(`sync:${id}`, `${API}/${id}/sync`);
    if (!json) return;
    const detail = json.results?.[0]?.error;
    setNote({ ok: json.ok !== false, text: [json.message, detail].filter(Boolean).join(" · ") || dt("تم تشغيل المزامنة.") });
    await load();
    if (json.ok !== false) onSynced?.();
  };

  const add = async () => {
    const accountId = form.accountId.trim().replace(/^act_/i, "");
    const json = await post("add", API, {
      category: "ADS", platform: "META",
      name: form.name.trim() || `Meta ${accountId}`,
      accountId: `act_${accountId}`,
      accessToken: form.accessToken.trim(),
      pixelId: form.pixelId.trim() || null,
      ...(form.appSecret.trim() ? { appSecret: form.appSecret.trim() } : {}),
    }) as ({ connection?: Connection; message?: string } | null);
    if (!json?.connection) return;
    setForm((current) => ({ ...EMPTY, pixelId: current.pixelId }));
    setOpen(false);
    await load();
    // Straight into a first sync: it is the only real test that the token can read this account.
    await sync(json.connection.id);
  };

  const ready = /^(act_)?\d{5,}$/i.test(form.accountId.trim()) && form.accessToken.trim().length >= 20 && form.pixelId.trim().length > 0;
  const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat(dashIntl("ar-EG-u-nu-latn"), { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : dt("لم تتم بعد"));

  return (
    <section className="rounded-xl border border-border bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Plug className="h-4 w-4 text-brand" />{dt("حسابات ميتا الإعلانية المربوطة")}</h2>
          <p className="mt-1 text-xs leading-5 text-slate-500">{dt("المقارنة مع ميتا تحتاج حسابًا إعلانيًا مربوطًا واحدًا على الأقل. تتم المزامنة تلقائيًا كل 3 ساعات.")}</p>
        </div>
        <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={() => setOpen((value) => !value)}>{open ? dt("إلغاء") : dt("ربط حساب إعلاني")}</Button>
      </div>

      {rows === null ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />{dt("جاري التحميل...")}</p>
      ) : rows.length === 0 ? (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">{dt("لا يوجد حساب إعلاني مربوط، لذلك لا تظهر أرقام ميتا في المقارنة أدناه.")}</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
              <div className="min-w-0">
                <p className="font-semibold text-slate-900"><bdi>{row.name}</bdi> <bdi dir="ltr" className="font-mono font-normal text-slate-500">{row.accountId}</bdi></p>
                <p className="mt-0.5 text-slate-500">
                  {dt("آخر مزامنة: {0}", [when(row.lastSyncAt)])} · {row.enabled ? row.status : dt("معطّل")}
                  {row.accessTokenMasked ? <> · <bdi dir="ltr" className="font-mono">{row.accessTokenMasked}</bdi></> : null}
                </p>
                {row.lastError ? <p className="mt-0.5 break-words text-red-700">{row.lastError}</p> : null}
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" className="min-h-10" disabled={busy !== null || !row.enabled} onClick={() => void sync(row.id)}>
                  {busy === `sync:${row.id}` ? <Loader2 className="me-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="me-1.5 h-3.5 w-3.5" />}{dt("مزامنة الآن")}
                </Button>
                <Button type="button" variant="ghost" size="sm" className="min-h-10" disabled={busy !== null} onClick={async () => { if (await post(`toggle:${row.id}`, `${API}/${row.id}/${row.enabled ? "disable" : "enable"}`)) await load(); }}>
                  {row.enabled ? dt("تعطيل") : dt("تفعيل")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {open ? (
        <form className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); if (ready && busy === null) void add(); }}>
          <div className="space-y-1.5"><Label htmlFor="meta-acct-id">{dt("رقم الحساب الإعلاني")}</Label><Input id="meta-acct-id" dir="ltr" inputMode="numeric" autoComplete="off" placeholder="act_1234567890" value={form.accountId} onChange={(event) => setForm({ ...form, accountId: event.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="meta-acct-name">{dt("اسم للتمييز (اختياري)")}</Label><Input id="meta-acct-name" autoComplete="off" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="meta-acct-token">{dt("توكن الوصول (صلاحية قراءة الإعلانات ads_read)")}</Label><Input id="meta-acct-token" dir="ltr" type="password" autoComplete="off" value={form.accessToken} onChange={(event) => setForm({ ...form, accessToken: event.target.value })} /><p className="text-[11px] leading-5 text-slate-500">{dt("يُحفظ على السيرفر ولا يُعرض بعد الحفظ. يُفضَّل توكن System User حتى لا تنتهي صلاحيته.")}</p></div>
          <div className="space-y-1.5"><Label htmlFor="meta-acct-pixel">{dt("رقم البكسل / مجموعة البيانات")}</Label><Input id="meta-acct-pixel" dir="ltr" inputMode="numeric" autoComplete="off" value={form.pixelId} onChange={(event) => setForm({ ...form, pixelId: event.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="meta-acct-secret">{dt("App Secret (فقط إذا طلبته ميتا)")}</Label><Input id="meta-acct-secret" dir="ltr" type="password" autoComplete="off" value={form.appSecret} onChange={(event) => setForm({ ...form, appSecret: event.target.value })} /></div>
          <div className="sm:col-span-2"><Button type="submit" className="min-h-11" disabled={!ready || busy !== null}>{busy === "add" ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" /> : null}{dt("حفظ وتجربة المزامنة")}</Button></div>
        </form>
      ) : null}

      {note ? <p role="status" className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${note.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>{note.text}</p> : null}
    </section>
  );
}
