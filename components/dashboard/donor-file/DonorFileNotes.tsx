"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dashDir, dt } from "@/lib/dashboard/i18n";
import { DONOR_NOTE_MAX } from "@/lib/dashboard/donor-file-notes";
import { fileDate } from "./message-labels";

type Note = { id: string; authorName: string | null; body: string; createdAt: string; canDelete: boolean };
type Activity = { id: string; createdAt: string; actorName: string | null; action: string; messageAr: string; messageEn: string | null };

/** The team's internal notes on a donor and the log of what was changed on the file. Never shown to the donor. */
export function DonorFileNotes({ userId }: { userId: string }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const endpoint = `/api/dashboard/donors/${userId}/notes`;

  const load = useCallback(async () => {
    setLoading(true); setError(false);
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      setNotes(Array.isArray(data.notes) ? data.notes : []);
      setActivity(Array.isArray(data.activity) ? data.activity : []);
    } catch { setError(true); }
    finally { setLoading(false); }
  }, [endpoint]);
  useEffect(() => { void load(); }, [load]);

  async function add(event: React.FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || saving) return;
    setSaving(true); setSaveError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body }) });
      if (!response.ok) throw new Error();
      const data = await response.json();
      setNotes((old) => [data.note, ...old]);
      setDraft("");
    } catch { setSaveError(dt("تعذّر حفظ الملاحظة. أعد المحاولة.")); }
    finally { setSaving(false); }
  }

  async function remove(note: Note) {
    setRemoving(note.id); setSaveError("");
    try {
      const response = await fetch(`${endpoint}?noteId=${note.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error();
      setNotes((old) => old.filter((item) => item.id !== note.id));
    } catch { setSaveError(dt("تعذّر حذف الملاحظة.")); }
    finally { setRemoving(null); }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2" data-donor-notes>
      <section className="space-y-3 rounded-lg border border-border bg-card p-4">
        <div>
          <h2 className="text-sm font-bold">{dt("ملاحظات الفريق")}</h2>
          <p className="text-xs text-muted-foreground">{dt("داخلية للفريق فقط، ولا تظهر للمتبرع.")}</p>
        </div>
        <form onSubmit={add} className="space-y-2">
          <textarea
            value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={DONOR_NOTE_MAX} rows={3} dir="auto"
            aria-label={dt("ملاحظة جديدة")} placeholder={dt("مثال: اتصلنا به، يفضّل التواصل مساءً.")}
            className="w-full rounded-md border border-border bg-background p-2 text-sm"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground tabular-nums" dir="ltr">{draft.length} / {DONOR_NOTE_MAX}</span>
            <Button type="submit" size="sm" disabled={saving || !draft.trim()} data-add-note className="min-h-9 bg-brand hover:bg-brand/90">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{dt("إضافة الملاحظة")}
            </Button>
          </div>
          {saveError && <p role="alert" className="text-xs text-red-700">{saveError}</p>}
        </form>
        {loading ? <p role="status" className="text-xs text-muted-foreground">{dt("جاري التحميل…")}</p>
          : error ? <div role="alert" className="space-y-2 text-xs text-red-700"><p>{dt("تعذّر تحميل الملاحظات.")}</p><Button type="button" size="sm" variant="outline" onClick={() => void load()}>{dt("إعادة المحاولة")}</Button></div>
          : notes.length === 0 ? <p className="text-xs text-muted-foreground" data-no-notes>{dt("لا توجد ملاحظات بعد.")}</p>
          : <ul className="space-y-2">{notes.map((note) => (
              <li key={note.id} className="rounded-md border border-border bg-background p-3" data-note>
                <p className="whitespace-pre-wrap break-words text-sm" dir="auto">{note.body}</p>
                <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span>{note.authorName || dt("عضو الفريق")} · <span dir="ltr">{fileDate(note.createdAt, true)}</span></span>
                  {note.canDelete && (
                    <button type="button" onClick={() => void remove(note)} disabled={removing === note.id} aria-label={dt("حذف الملاحظة")} title={dt("حذف الملاحظة")} data-remove-note className="inline-flex h-8 w-8 items-center justify-center rounded text-slate-500 hover:text-red-700 disabled:opacity-40">
                      {removing === note.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </button>
                  )}
                </div>
              </li>
            ))}</ul>}
      </section>
      <section className="space-y-3 rounded-lg border border-border bg-card p-4">
        <div>
          <h2 className="text-sm font-bold">{dt("سجل الملف")}</h2>
          <p className="text-xs text-muted-foreground">{dt("ما غيّره الفريق على هذا الملف، الأحدث أولًا.")}</p>
        </div>
        {loading ? <p role="status" className="text-xs text-muted-foreground">{dt("جاري التحميل…")}</p>
          : error ? null
          : activity.length === 0 ? <p className="text-xs text-muted-foreground">{dt("لا توجد تغييرات مسجّلة على هذا الملف.")}</p>
          : <ul className="divide-y divide-border">{activity.map((row) => (
              <li key={row.id} className="py-2 text-sm" data-activity>
                <p dir="auto">{dashDir() === "rtl" ? row.messageAr : row.messageEn || row.messageAr}</p>
                <p className="text-[11px] text-muted-foreground">{row.actorName || "—"} · <span dir="ltr">{fileDate(row.createdAt, true)}</span></p>
              </li>
            ))}</ul>}
      </section>
    </div>
  );
}
