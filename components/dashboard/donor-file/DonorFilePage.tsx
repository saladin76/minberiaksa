"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import ReactCountryFlag from "react-country-flag";
import { ArrowRight, Check, Copy, Loader2, Mail, MessageCircle, Pencil, UserCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCurrency } from "@/context/CurrencyContext";
import { dashDir, dt } from "@/lib/dashboard/i18n";
import { LOCALE_LABELS } from "@/lib/locales";
import { userHasDashboardPermission } from "@/lib/dashboard/permissions";
import { mapApiUserToProfileCard, type UserProfileCardData } from "@/lib/dashboard/user-profile-card";
import { resolveUserCountry } from "@/lib/dashboard/resolve-user-country";
import { GENDER_LABEL_AR, ageFromBirthdate, formatBirthdateAr, normalizeGender } from "@/lib/dashboard/user-demographics";
import DonorAccountInvitation from "@/components/dashboard/DonorAccountInvitation";
import DonorContactStatus from "@/components/dashboard/DonorContactStatus";
import { DonorGatewayOverride } from "@/components/dashboard/DonorGatewayOverride";
import { DonorAttributionJourney } from "@/components/dashboard/DonorAttributionJourney";
import { DonorCommunicationHistory } from "@/components/dashboard/DonorCommunicationHistory";
import { DonorProfileEditor } from "@/components/dashboard/DonorProfileEditor";
import { SendTemplateDialog } from "@/components/dashboard/SendTemplateDialog";
import { SmartWhatsappDialog } from "@/components/dashboard/SmartWhatsappDialog";
import { SubscriptionRequestsPanel } from "@/components/dashboard/SubscriptionRequestsPanel";
import { UserDonationsTable, type DonationRow, type DonorSubscription } from "@/components/dashboard/UserDonationsTable";
import { summarizeDonorFile } from "@/lib/dashboard/donor-file-summary";
import { DonorFileNotes } from "./DonorFileNotes";
import { fileDate } from "./message-labels";

const TABS = ["summary", "donations", "plans", "contact", "notes"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = {
  get summary() { return dt("الملخص"); },
  get donations() { return dt("التبرعات"); },
  get plans() { return dt("الاشتراكات والطلبات"); },
  get contact() { return dt("التواصل"); },
  get notes() { return dt("الملاحظات والسجل"); },
};

function Stat({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: "warn" }) {
  return (
    <div className={`min-w-0 rounded-lg border p-3 ${tone === "warn" ? "border-amber-200 bg-amber-50/50" : "border-border bg-card"}`} data-stat>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="mt-1 break-words text-lg font-bold leading-tight text-foreground">{value}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-end text-foreground">{children}</span>
    </div>
  );
}

/** One donor's whole file. The dialog stays the quick look; this is where the team works on the donor. */
export function DonorFilePage({ userId }: { userId: string }) {
  const { data: session } = useSession();
  const { convertToCurrency } = useCurrency();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const requested = params.get("tab") as Tab | null;
  const tab: Tab = requested && TABS.includes(requested) ? requested : "summary";

  const [user, setUser] = useState<UserProfileCardData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "denied" | "missing" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [rows, setRows] = useState<DonationRow[] | null>(null);
  const [plans, setPlans] = useState<DonorSubscription[]>([]);
  const [badges, setBadges] = useState<Array<{ id: string; name: string; translatedName?: string; color: string }>>([]);
  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);

  const viewerIsAdmin = session?.user?.role === "ADMIN";
  const canMessage = userHasDashboardPermission(session?.user, "messages");
  const canEmail = userHasDashboardPermission(session?.user, "templates");
  const canSeePlans = userHasDashboardPermission(session?.user, "monthly");

  useEffect(() => {
    let active = true;
    setState("loading");
    fetch(`/api/users/${userId}?summary=1`, { cache: "no-store" })
      .then(async (response) => {
        if (!active) return;
        if (response.status === 403) return setState("denied");
        if (response.status === 404) return setState("missing");
        if (!response.ok) return setState("failed");
        const mapped = mapApiUserToProfileCard((await response.json())?.user);
        if (!active) return;
        if (!mapped) return setState("missing");
        setUser(mapped);
        setState("ready");
      })
      .catch(() => { if (active) setState("failed"); });
    return () => { active = false; };
  }, [userId, attempt]);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/badges?locale=ar").then((r) => (r.ok ? r.json() : null)).then((d) => { if (active && d?.badges) setBadges(d.badges); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  const onLoaded = useCallback((data: { rows: DonationRow[]; subscriptions: DonorSubscription[] }) => {
    setRows(data.rows);
    setPlans(data.subscriptions);
  }, []);

  const formatMoney = useCallback((n: number) => {
    const r = convertToCurrency(n);
    if (r?.convertedValue != null && r?.currency) {
      const sym = r.currency === "USD" ? "$" : r.currency === "EUR" ? "€" : r.currency === "GBP" ? "£" : `${r.currency} `;
      return `${sym}${(typeof r.convertedValue === "number" ? r.convertedValue : 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
    }
    return `$${(typeof n === "number" ? n : 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  }, [convertToCurrency]);

  const summary = useMemo(() => (rows ? summarizeDonorFile(rows, plans) : null), [rows, plans]);

  const go = (next: Tab) => {
    const query = new URLSearchParams(params.toString());
    if (next === "summary") query.delete("tab"); else query.set("tab", next);
    const text = query.toString();
    router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
  };

  if (state !== "ready" || !user) {
    return (
      <main dir={dashDir()} className="mx-auto w-full max-w-6xl p-3 sm:p-6 lg:p-8" data-donor-file={state}>
        <Link href="/dashboard/users/donors" className="inline-flex min-h-9 items-center gap-1 text-sm text-brand hover:underline"><ArrowRight className="h-4 w-4 ltr:rotate-180" />{dt("المتبرعون")}</Link>
        <div className="mt-6 rounded-lg border border-border bg-card p-10 text-center" role={state === "loading" ? "status" : "alert"}>
          {state === "loading" ? <><Loader2 className="mx-auto h-5 w-5 animate-spin text-brand" /><p className="mt-2 text-sm text-muted-foreground">{dt("جاري تحميل الملف…")}</p></>
            : state === "denied" ? <p className="text-sm font-semibold">{dt("لا تملك صلاحية فتح هذا الملف.")}</p>
            : state === "missing" ? <p className="text-sm font-semibold">{dt("لا يوجد متبرع بهذا المعرّف.")}</p>
            : <div className="space-y-3"><p className="text-sm font-semibold">{dt("تعذّر تحميل الملف. تحقق من الاتصال ثم أعد المحاولة.")}</p><Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>{dt("إعادة المحاولة")}</Button></div>}
        </div>
      </main>
    );
  }

  const country = resolveUserCountry(user);
  const gender = normalizeGender(user.gender);
  const birthdate = formatBirthdateAr(user.birthdate);
  const age = ageFromBirthdate(user.birthdate);
  const isDonor = user.role === "DONOR";
  const count = user.totalDonationsCount ?? 0;
  const total = user.totalDonatedAmountUSD ?? 0;
  const copyId = async () => {
    try { await navigator.clipboard.writeText(user.id); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { /* clipboard refused */ }
  };

  return (
    <main dir={dashDir()} className="mx-auto w-full max-w-6xl space-y-4 p-3 sm:p-6 lg:p-8" data-donor-file="ready">
      <Link href="/dashboard/users/donors" className="inline-flex min-h-9 items-center gap-1 text-sm text-brand hover:underline"><ArrowRight className="h-4 w-4 ltr:rotate-180" />{dt("المتبرعون")}</Link>

      <header className="rounded-xl bg-gradient-to-br from-slate-800 to-slate-700 p-4 text-white sm:p-5" data-donor-header>
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/15 ring-2 ring-white/10">
            {user.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.image} alt="" className="h-full w-full object-cover" />
            ) : <UserCircle className="h-8 w-8 text-white/80" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-words text-xl font-bold">{user.name || "—"}</h1>
              {isDonor ? (
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${user.accountStatus === "MEMBER" ? "bg-emerald-500/25 text-emerald-100" : "bg-white/15 text-white"}`} data-account-status>
                  {user.accountStatus === "MEMBER" ? dt("عضو مسجّل") : dt("متبرع بلا حساب")}
                </span>
              ) : <span className="rounded-full bg-brand-orange px-2 py-0.5 text-[11px] font-semibold text-white">{dt("عضو في الفريق")}</span>}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white/80">
              {country.name && country.name !== "—" ? (
                <span className="inline-flex items-center gap-1.5">
                  {country.code ? <ReactCountryFlag countryCode={country.code} svg style={{ width: "1.05em", height: "1.05em" }} /> : null}{country.name}
                </span>
              ) : null}
              {user.email ? <span className="break-all" dir="ltr">{user.email}</span> : null}
              {user.phone ? <span className="whitespace-nowrap" dir="ltr">{user.phone}</span> : null}
            </div>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto" data-donor-actions>
            {canMessage && (
              <Button size="sm" onClick={() => setWhatsappOpen(true)} disabled={!user.phone} title={!user.phone ? dt("لا يوجد رقم هاتف") : undefined} className="min-h-10 gap-1.5 bg-[#25D366] text-white hover:bg-[#25D366]/90">
                <MessageCircle className="h-4 w-4" />{dt("واتساب")}
              </Button>
            )}
            {canMessage && user.phone && (
              <Button asChild size="sm" variant="outline" className="min-h-10 gap-1.5 border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white">
                <Link href={`/dashboard/communication/conversations?phone=${encodeURIComponent(user.phone)}`}><MessageCircle className="h-4 w-4" />{dt("محادثة واتساب")}</Link>
              </Button>
            )}
            {canEmail && (
              <Button size="sm" onClick={() => setEmailOpen(true)} disabled={!user.email} title={!user.email ? dt("لا يوجد بريد إلكتروني") : undefined} className="min-h-10 gap-1.5 bg-brand hover:bg-brand/90">
                <Mail className="h-4 w-4" />{dt("بريد")}
              </Button>
            )}
            {viewerIsAdmin && isDonor && (
              <Button size="sm" variant="outline" onClick={() => setEditing(true)} data-edit-donor className="min-h-10 gap-1.5 border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white">
                <Pencil className="h-4 w-4" />{dt("تعديل البيانات")}
              </Button>
            )}
          </div>
        </div>
      </header>

      <div className="-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0">
        <div role="tablist" aria-label={dt("أقسام ملف المتبرع")} className="flex w-max min-w-full gap-1 rounded-lg border border-border bg-card p-1">
          {TABS.map((key) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} data-tab={key} onClick={() => go(key)}
              className={`min-h-10 whitespace-nowrap rounded-md px-3 text-sm font-semibold transition-colors ${tab === key ? "bg-brand text-white" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
              {TAB_LABEL[key]}
            </button>
          ))}
        </div>
      </div>

      {tab === "summary" && (
        <div className="space-y-4" data-panel="summary">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={dt("إجمالي ما تبرع به")} value={<span dir="ltr">{formatMoney(total)}</span>} hint={dt("التبرعات الناجحة فقط")} />
            <Stat label={dt("عدد التبرعات الناجحة")} value={count} hint={summary && summary.failed > 0 ? dt("ومحاولات فاشلة: {0}", [summary.failed]) : undefined} />
            <Stat label={dt("متوسط التبرع")} value={<span dir="ltr">{count > 0 ? formatMoney(total / count) : "—"}</span>} />
            <Stat label={dt("آخر تبرع")} value={fileDate(user.lastDonationAt)} hint={user.firstDonationAt ? `${dt("أول تبرع")}: ${fileDate(user.firstDonationAt)}` : undefined} />
            <Stat label={dt("الاشتراكات الدورية النشطة")} value={summary ? summary.activeRecurring : "…"} hint={summary && summary.troubledRecurring > 0 ? dt("متعثرة: {0}", [summary.troubledRecurring]) : undefined} tone={summary && summary.troubledRecurring > 0 ? "warn" : undefined} />
            {summary && summary.ramadan > 0 ? <Stat label={dt("جدولة رمضان")} value={summary.ramadanActive > 0 ? dt("نشطة") : dt("منتهية أو متوقفة")} hint={dt("منفصلة عن الاشتراكات الدورية")} /> : null}
            {summary && summary.certificates > 0 ? <Stat label={dt("الشهادات الصادرة")} value={summary.certificates} /> : null}
            {summary && summary.pendingTransfers > 0 ? <Stat label={dt("تحويلات بانتظار التأكيد")} value={summary.pendingTransfers} tone="warn" /> : null}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-lg border border-border bg-card p-4">
              <h2 className="mb-1 text-sm font-bold">{dt("معلومات التواصل")}</h2>
              <Row label={dt("البريد")}><span dir="ltr" className="break-all">{user.email ?? "—"}</span></Row>
              <Row label={dt("الهاتف")}><span dir="ltr">{user.phone ?? "—"}</span></Row>
              <Row label={dt("الدولة")}>{country.name}</Row>
              <Row label={dt("الموقع")}>{[user.city, user.region].filter(Boolean).join(" · ") || "—"}</Row>
              <Row label={dt("اللغة")}>{LOCALE_LABELS[user.preferredLang as keyof typeof LOCALE_LABELS] ?? "—"}</Row>
            </section>
            <section className="rounded-lg border border-border bg-card p-4">
              <h2 className="mb-1 text-sm font-bold">{dt("بيانات الحساب")}</h2>
              <Row label={dt("الجنس")}>{gender ? GENDER_LABEL_AR[gender] : "—"}</Row>
              <Row label={dt("تاريخ الميلاد")}>{birthdate ? <>{birthdate}{age !== null ? <span className="text-muted-foreground"> {dt(" · {0} سنة", [age])}</span> : null}</> : "—"}</Row>
              <Row label={dt("التسجيل")}>{fileDate(user.createdAt)}</Row>
              <Row label={dt("آخر تحديث")}>{fileDate(user.updatedAt)}</Row>
              <Row label={dt("المعرّف")}>
                <button type="button" onClick={copyId} className="inline-flex items-center gap-1 font-mono text-xs hover:text-brand" title={dt("نسخ المعرّف")}>
                  <span dir="ltr" className="break-all">{user.id}</span>{copied ? <Check className="h-3 w-3 shrink-0 text-emerald-600" /> : <Copy className="h-3 w-3 shrink-0 opacity-60" />}
                </button>
              </Row>
            </section>
          </div>

          {summary && summary.topProjects.length > 0 && (
            <section className="rounded-lg border border-border bg-card p-4" data-top-projects>
              <h2 className="mb-2 text-sm font-bold">{dt("أكثر ما دعمه")}</h2>
              <ul className="space-y-1.5">
                {summary.topProjects.map((project) => (
                  <li key={project.name} className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate" title={project.name}>{project.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{dt("{0} تبرع", [project.count])}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {isDonor && canMessage && <DonorContactStatus userId={user.id} />}
          {isDonor && <DonorAccountInvitation userId={user.id} />}
          {isDonor && viewerIsAdmin && <DonorGatewayOverride userId={user.id} />}

          {(user.badgeIds ?? []).length > 0 && (
            <section className="rounded-lg border border-border bg-card p-4">
              <h2 className="mb-2 text-sm font-bold">{dt("الشارات")}</h2>
              <div className="flex flex-wrap gap-1.5">
                {user.badgeIds.map((id) => {
                  const badge = badges.find((item) => item.id === id);
                  return badge ? <span key={id} className="inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium text-white" style={{ backgroundColor: badge.color }}>{badge.translatedName || badge.name}</span> : null;
                })}
              </div>
            </section>
          )}

          {count > 0 && isDonor && <DonorAttributionJourney donorId={user.id} />}
        </div>
      )}

      {/* One table instance for both tabs, so the donor's rows are fetched once however the team moves between tabs. */}
      <div className={tab === "donations" || tab === "plans" ? "" : "hidden"} data-panel={tab === "plans" ? "plans" : "donations"}>
        <UserDonationsTable userId={user.id} formatMoney={formatMoney} detailed section={tab === "plans" ? "plans" : "history"} onLoaded={onLoaded} />
      </div>
      {tab === "plans" && (
        canSeePlans ? (
          <section className="space-y-2" data-donor-requests>
            <h2 className="text-sm font-bold">{dt("طلبات المتبرع على اشتراكاته")}</h2>
            <SubscriptionRequestsPanel donorId={user.id} />
          </section>
        ) : <p className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">{dt("طلبات إدارة التبرع تظهر لمن يملك صلاحية التبرعات الدورية.")}</p>
      )}

      {tab === "contact" && (
        <div className="space-y-4" data-panel="contact">
          {canMessage ? <><DonorContactStatus userId={user.id} /><DonorCommunicationHistory userId={user.id} embedded /></>
            : <p className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">{dt("سجل الرسائل يظهر لمن يملك صلاحية الرسائل.")}</p>}
        </div>
      )}

      {tab === "notes" && <div data-panel="notes"><DonorFileNotes userId={user.id} /></div>}

      <SendTemplateDialog open={emailOpen} onOpenChange={setEmailOpen} channel="email" target={{ kind: "user", userId: user.id }} />
      <SmartWhatsappDialog open={whatsappOpen} onOpenChange={setWhatsappOpen} userId={user.id} userName={user.name} phone={user.phone} />
      {editing && <DonorProfileEditor key={user.updatedAt} user={user} canEditEmail={viewerIsAdmin} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setAttempt((n) => n + 1); }} />}
    </main>
  );
}
