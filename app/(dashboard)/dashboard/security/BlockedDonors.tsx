"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import axios from "axios";
import { toast } from "react-hot-toast";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { dt, dashIntl } from "@/lib/dashboard/i18n";

/**
 * Everyone blocked by hand, in one list, so a block put on during an incident
 * can be found and lifted afterwards. A block nobody can see is a block nobody
 * remembers to undo, and a donor quietly refused forever.
 *
 * Blocks are also made and lifted from the donor's own card; this is the
 * overview, not a second mechanism.
 */

type Row = {
  id: string;
  userId: string | null;
  emailHint: string | null;
  phoneHint: string | null;
  reason: string;
  blockedBy: string;
  blockedAt: string;
};
type Donor = { id: string; name: string | null; email: string | null; phone: string | null };

const API = "/api/admin/site-security/donor-block";

export default function BlockedDonors({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [donors, setDonors] = useState<Record<string, Donor>>({});
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const { data } = await axios.get<{ rows: Row[]; donors: Donor[]; truncated: boolean }>(API, { timeout: 20000 });
      setRows(data.rows);
      setDonors(Object.fromEntries((data.donors ?? []).map((d) => [d.id, d])));
      setTruncated(Boolean(data.truncated));
    } catch {
      setError(dt("تعذر تحميل قائمة المحظورين"));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const unblock = async (id: string) => {
    if (busy) return;
    setBusy(id);
    try {
      await axios.delete(API, { data: { id, reason: reason.trim() }, timeout: 15000 });
      toast.success(dt("تم رفع الحظر"));
      setAsking(null);
      setReason("");
      await load();
      onChanged?.();
    } catch {
      toast.error(dt("تعذّر رفع الحظر"));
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
  if (!rows) return <div className="h-48 animate-pulse rounded-xl bg-slate-100" />;

  return (
    <div className="space-y-4">
      <p className="text-sm leading-7 text-slate-600">
        {dt("الحظر يتم من كارت المتبرع نفسه. المحظور لا يقدر يتبرع من حسابه ولا كزائر بنفس البريد أو الهاتف، لكنه يقدر يسجّل دخوله، وتبرعاته الدورية القائمة تكمل.")}
      </p>

      {truncated && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status">
          {dt("القائمة طويلة جداً ولا تُعرض كاملة. راجع المحظورين القدامى وارفع ما لم يعد له داعٍ.")}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="rounded-xl border bg-white p-6 text-sm text-slate-500">
          {dt("لا يوجد متبرعون محظورون. ده الوضع الطبيعي.")}
        </div>
      ) : (
        <ul className="divide-y rounded-xl border bg-white">
          {rows.map((row) => {
            const donor = row.userId ? donors[row.userId] : undefined;
            const who = donor
              ? [donor.name, donor.email].filter(Boolean).join(" · ")
              : [row.emailHint, row.phoneHint].filter(Boolean).join(" · ") || row.id;
            return (
              <li key={row.id} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{who}</span>
                      {row.userId && (
                        <Link
                          href={`/dashboard/users/donors/${row.userId}`}
                          className="inline-flex items-center gap-1 text-xs text-brand hover:underline"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          {dt("الملف الكامل")}
                        </Link>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-6 text-slate-600">{row.reason}</p>
                    <p className="text-xs text-slate-500">
                      {row.blockedBy}
                      {row.blockedAt ? ` · ${new Date(row.blockedAt).toLocaleString(dashIntl("ar"), { timeZone: "Europe/Istanbul" })}` : ""}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={Boolean(busy)}
                    onClick={() => { setAsking(asking === row.id ? null : row.id); setReason(""); }}
                  >
                    {busy === row.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : dt("رفع الحظر")}
                  </Button>
                </div>

                {asking === row.id && (
                  <div className="mt-3 rounded-lg border bg-slate-50 p-3">
                    <Input
                      className="h-9 text-sm"
                      value={reason}
                      maxLength={300}
                      autoFocus
                      placeholder={dt("سبب رفع الحظر (اختياري)")}
                      onChange={(e) => setReason(e.target.value)}
                    />
                    <div className="mt-2 flex gap-2">
                      <Button type="button" size="sm" disabled={Boolean(busy)} onClick={() => void unblock(row.id)}>
                        {dt("تأكيد رفع الحظر")}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => { setAsking(null); setReason(""); }}>
                        {dt("إلغاء")}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
