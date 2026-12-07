"use client";

import { useState, useCallback, useEffect, useMemo } from "react";
import axios from "axios";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Loader2, ScrollText, Users, Heart, LayoutList,
  Search, X, ShieldCheck, UserCog, HandHeart, UserX,
  CalendarDays, Download,
} from "lucide-react";
import Link from "next/link";
import { useViewUserProfile } from "@/context/ViewUserProfileContext";
import { toast } from "react-hot-toast";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { displayActorName } from "@/lib/dashboard/audit-log-display";
import { dashDir, dashIntl, dt } from "@/lib/dashboard/i18n";

type AuditRow = {
  id: string;
  createdAt: string;
  actorId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  actorName: string | null;
  actorRole: string;
  action: string;
  messageAr: string;
  messageEn: string | null;
  stream?: string | null;
};

type TimePreset = "today" | "7d" | "30d" | "custom" | "all";
type StreamMode = "all" | "TEAM" | "DONOR";

function RoleIcon({ role }: { role: string }) {
  if (role === "ADMIN")
    return (
      <span title={dt("مدير")} className="shrink-0">
        <ShieldCheck className="w-3.5 h-3.5 text-brand" />
      </span>
    );
  if (role === "STAFF")
    return (
      <span title={dt("طاقم")} className="shrink-0">
        <UserCog className="w-3.5 h-3.5 text-brand-orange" />
      </span>
    );
  if (role === "DONOR")
    return (
      <span title={dt("متبرع")} className="shrink-0">
        <HandHeart className="w-3.5 h-3.5 text-rose-500" />
      </span>
    );
  return (
    <span title={dt("زائر")} className="shrink-0">
      <UserX className="w-3.5 h-3.5 text-slate-400" />
    </span>
  );
}

function streamBadge(row: AuditRow) {
  if (row.stream === "DONOR")
    return <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 ms-1.5">{dt("متبرع")}</span>;
  if (row.stream === "TEAM")
    return <span className="text-[10px] px-1.5 py-0.5 rounded bg-brand/10 text-brand ms-1.5">{dt("فريق")}</span>;
  return null;
}

function getDateRange(preset: TimePreset, customFrom: string, customTo: string) {
  const now = new Date();
  if (preset === "today") {
    const start = new Date(now); start.setHours(0, 0, 0, 0);
    return { dateFrom: start.toISOString(), dateTo: now.toISOString() };
  }
  if (preset === "7d") {
    const start = new Date(now); start.setDate(start.getDate() - 7);
    return { dateFrom: start.toISOString(), dateTo: now.toISOString() };
  }
  if (preset === "30d") {
    const start = new Date(now); start.setDate(start.getDate() - 30);
    return { dateFrom: start.toISOString(), dateTo: now.toISOString() };
  }
  if (preset === "custom" && customFrom) {
    return {
      dateFrom: new Date(customFrom).toISOString(),
      dateTo: customTo ? new Date(customTo + "T23:59:59").toISOString() : now.toISOString(),
    };
  }
  return {};
}

const STREAM_TABS = [
  { value: "all" as const, get label() { return dt("الكل"); }, icon: LayoutList },
  { value: "TEAM" as const, get label() { return dt("الفريق"); }, icon: Users },
  { value: "DONOR" as const, get label() { return dt("المتبرعون"); }, icon: Heart },
];

const TIME_PRESETS: { value: TimePreset; label: string }[] = [
  { value: "all", get label() { return dt("آخر 100"); } },
  { value: "today", get label() { return dt("اليوم"); } },
  { value: "7d", get label() { return dt("7 أيام"); } },
  { value: "30d", get label() { return dt("30 يوم"); } },
  { value: "custom", get label() { return dt("مخصص"); } },
];

function LogTable({
  streamMode,
  userFilter,
  timePreset,
  customFrom,
  customTo,
}: {
  streamMode: StreamMode;
  userFilter: string;
  timePreset: TimePreset;
  customFrom: string;
  customTo: string;
}) {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const { openUserProfile } = useViewUserProfile();

  const dateRange = useMemo(
    () => getDateRange(timePreset, customFrom, customTo),
    [timePreset, customFrom, customTo]
  );

  const fetchPage = useCallback(
    async (p: number, append: boolean) => {
      if (p === 1) setLoading(true);
      else setLoadingMore(true);
      try {
        const res = await axios.get("/api/admin/audit-logs", {
          params: {
            ...(streamMode !== "all" ? { stream: streamMode } : {}),
            page: p,
            limit: timePreset === "all" ? 100 : 500,
            ...(userFilter.trim() ? { q: userFilter.trim() } : {}),
            ...dateRange,
          },
        });
        const list = res.data?.logs ?? [];
        setLogs((prev) => (append ? [...prev, ...list] : list));
        setTotal(res.data?.pagination?.total ?? 0);
      } catch {
        toast.error(dt("تعذر تحميل السجل"));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [streamMode, timePreset, dateRange, userFilter]
  );

  useEffect(() => {
    setPage(1);
    fetchPage(1, false);
  }, [fetchPage]);

  const loadMore = () => {
    const next = page + 1;
    setPage(next);
    fetchPage(next, true);
  };

  // The search runs in the database (name or description), over the whole log and not only the loaded rows.
  const filtered = logs;

  const hasMore = logs.length < total;
  const showStreamBadge = streamMode === "all";
  const colSpan = 3;

  return (
    <Card className="border-border shadow-sm" dir={dashDir()}>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80">
                <th className="py-3 px-4 font-semibold text-slate-600 whitespace-nowrap w-32">{dt("الوقت")}</th>
                <th className="py-3 px-4 font-semibold text-slate-600 whitespace-nowrap w-44">{dt("الاسم")}</th>
                <th className="py-3 px-4 font-semibold text-slate-600">{dt("الوصف")}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={colSpan} className="py-16 text-center">
                    <Loader2 className="w-7 h-7 animate-spin mx-auto text-slate-400" />
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={colSpan} className="py-12 text-center text-slate-400 text-sm">
                    {userFilter ? dt("لا توجد نتائج لهذا البحث") : dt("لا توجد أحداث مسجّلة")}
                  </td>
                </tr>
              ) : (
                filtered.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100 hover:bg-slate-50/60 transition-colors">
                    <td className="py-3 px-4 text-slate-400 whitespace-nowrap text-xs tabular-nums">
                      {new Date(row.createdAt).toLocaleString(dashIntl("ar-EG"), {
                        dateStyle: "short",
                        timeStyle: "short",
                        timeZone: "Europe/Istanbul",
                      })}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <RoleIcon role={row.actorRole} />
                        {row.actorRole === "DONOR" && row.actorId && /^[a-f0-9]{24}$/i.test(row.actorId) ? (
                          <button type="button" data-open-donor onClick={() => void openUserProfile(row.actorId!)} className="text-slate-800 font-medium text-sm underline-offset-2 hover:underline">
                            {displayActorName(row)}
                          </button>
                        ) : (
                          <span className="text-slate-800 font-medium text-sm">
                            {displayActorName(row)}
                          </span>
                        )}
                        {showStreamBadge && streamBadge(row)}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-600 leading-snug">
                      {row.messageAr}
                      {row.entityType === "Donation" && row.entityId && /^[a-f0-9]{24}$/i.test(row.entityId) ? (
                        <Link href={`/dashboard?donationId=${row.entityId}`} data-open-donation className="ms-2 whitespace-nowrap text-xs font-bold text-brand hover:underline">{dt("فتح التبرع")}</Link>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {hasMore && !loading && (
          <div className="p-3 border-t border-slate-100 text-center">
            <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? <Loader2 className="w-4 h-4 animate-spin" /> : dt("تحميل المزيد")}
            </Button>
          </div>
        )}

        <div className="px-4 py-2 border-t border-slate-100 flex items-center justify-between">
          <p className="text-xs text-slate-400">
            {dt("عرض {0} من {1} إجمالي", [logs.length, total])}
          </p>
          {timePreset === "all" && total > 100 && (
            <p className="text-xs text-brand">
              {dt("يُعرض آخر 100  اختر نطاقاً زمنياً لعرض المزيد")}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export default function DashboardLogsPage() {
  // Opens on what the team did: that is the question this page answers, and donor activity is one press away.
  const [stream, setStream] = useState<StreamMode>("TEAM");
  const [userFilter, setUserFilter] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { const t = setTimeout(() => setQuery(userFilter.trim()), 400); return () => clearTimeout(t); }, [userFilter]);
  const [timePreset, setTimePreset] = useState<TimePreset>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  return (
    <div className="min-h-0 space-y-5" dir={dashDir()}>
      <PageHeader
        title={dt("سجل النشاط")}
        description={dt("سجل ما نفّذه الفريق والمتبرعون. الأحداث التلقائية (الجدولة، التتبّع، الرسائل الآلية) لا تظهر هنا.")}
        icon={ScrollText}
      />

      {/* Compact filter bar */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-wrap items-center gap-2">

        {/* Stream filter */}
        <div className="flex items-center gap-0.5 bg-white border border-slate-200 rounded-lg p-0.5">
          {STREAM_TABS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              onClick={() => setStream(value)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-all ${
                stream === value
                  ? "bg-brand text-white shadow-sm"
                  : "text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="h-6 w-px bg-slate-200 hidden sm:block" />

        {/* Time preset */}
        <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg p-0.5">
          <CalendarDays className="w-3.5 h-3.5 text-slate-400 mx-2" />
          {TIME_PRESETS.map(({ value, label }) => (
            <button
              key={value}
              onClick={() => setTimePreset(value)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-all ${
                timePreset === value
                  ? "bg-brand text-white shadow-sm"
                  : "text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Custom date inputs */}
        {timePreset === "custom" && (
          <>
            <div className="h-6 w-px bg-slate-200 hidden sm:block" />
            <div className="flex items-center gap-1.5">
              <Input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="h-8 text-xs w-36 bg-white"
                placeholder={dt("من")}
              />
              <span className="text-slate-400 text-xs">—</span>
              <Input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="h-8 text-xs w-36 bg-white"
                placeholder={dt("إلى")}
              />
            </div>
          </>
        )}

        <div className="h-6 w-px bg-slate-200 hidden sm:block" />

        {/* User search */}
        <div className="relative flex-1 min-w-[160px] max-w-xs">
          <Search className="absolute end-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
          <Input
            placeholder={dt("بحث بالاسم أو الوصف…")}
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            className="pe-8 h-8 text-xs bg-white"
          />
          {userFilter && (
            <button
              onClick={() => setUserFilter("")}
              className="absolute start-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <a
          data-export-csv
          href={`/api/admin/audit-logs?${new URLSearchParams({ format: "csv", ...(stream !== "all" ? { stream } : {}), ...(query ? { q: query } : {}), ...getDateRange(timePreset, customFrom, customTo) } as Record<string, string>).toString()}`}
          className="ms-auto inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
          title={dt("يصدّر ما يطابق الفلاتر الحالية، حتى 5000 سطر")}
        >
          <Download className="w-3.5 h-3.5" />
          {dt("تصدير CSV")}
        </a>
      </div>

      {/* Icon legend */}
      {/* <div className="flex items-center gap-4 text-xs text-slate-500 px-1">
        <span className="flex items-center gap-1"><ShieldCheck className="w-3.5 h-3.5 text-brand" /> مدير</span>
        <span className="flex items-center gap-1"><UserCog className="w-3.5 h-3.5 text-brand-orange" /> طاقم</span>
        <span className="flex items-center gap-1"><HandHeart className="w-3.5 h-3.5 text-rose-500" /> متبرع</span>
      </div> */}

      {/* Table */}
      <LogTable
        streamMode={stream}
        userFilter={query}
        timePreset={timePreset}
        customFrom={customFrom}
        customTo={customTo}
      />
    </div>
  );
}
