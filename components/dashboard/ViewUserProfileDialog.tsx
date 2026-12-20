"use client";

import * as React from "react";
import Link from "next/link";
import axios from "axios";
import { toast } from "react-hot-toast";
import { useSession } from "next-auth/react";
import {
  Dialog,
  DialogOverlay,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { LOCALE_LABELS } from "@/lib/locales";
import {
  UserCircle,
  Mail,
  Globe,
  Phone,
  Calendar,
  Award,
  MapPin,
  Receipt,
  MessageCircle,
  ExternalLink,
  Loader2,
  Save,
  Settings2,
  Languages,
  Clock,
  Hash,
  Copy,
  Check,
  TrendingUp,
  Cake,
  CircleHelp,
  ShieldBan,
  ShieldCheck,
} from "lucide-react";
import type { LucideProps } from "lucide-react";
import ReactCountryFlag from "react-country-flag";
import { useCurrency } from "@/context/CurrencyContext";
import { cn } from "@/lib/utils";
import { ACTION_PERMISSION_ROWS, DASHBOARD_PERMISSION_ROWS } from "@/lib/dashboard/nav-config";
import { userHasDashboardPermission } from "@/lib/dashboard/permissions";
import type { UserProfileCardData } from "@/lib/dashboard/user-profile-card";
import DonorAccountInvitation from "@/components/dashboard/DonorAccountInvitation";
import DonorContactStatus from "@/components/dashboard/DonorContactStatus";
import { DonorGatewayOverride } from "@/components/dashboard/DonorGatewayOverride";
import { resolveUserCountry } from "@/lib/dashboard/resolve-user-country";
import {
  GENDER_LABEL_AR,
  ageFromBirthdate,
  formatBirthdateAr,
  normalizeGender,
} from "@/lib/dashboard/user-demographics";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SendTemplateDialog } from "@/components/dashboard/SendTemplateDialog";
import { SmartWhatsappDialog } from "@/components/dashboard/SmartWhatsappDialog";
import { dashDir, dashIntl, dt, dtx } from "@/lib/dashboard/i18n";
import { fileDate } from "@/components/dashboard/donor-file/message-labels";

// lucide-react is pinned at 0.474, which predates its `Mars`/`Venus` icons.
// They are redrawn here with lucide's own geometry and default attributes so
// they sit beside `CircleHelp` unchanged, without moving the whole icon set.
const lucideDefaults = {
  xmlns: "http://www.w3.org/2000/svg",
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const Mars = ({ size, ...props }: LucideProps) => (
  <svg {...lucideDefaults} {...props} width={size ?? props.width ?? 24} height={size ?? props.height ?? 24}>
    <path d="M16 3h5v5" />
    <path d="m21 3-6.75 6.75" />
    <circle cx="10" cy="14" r="6" />
  </svg>
);

const Venus = ({ size, ...props }: LucideProps) => (
  <svg {...lucideDefaults} {...props} width={size ?? props.width ?? 24} height={size ?? props.height ?? 24}>
    <path d="M12 15v7" />
    <path d="M9 19h6" />
    <circle cx="12" cy="9" r="6" />
  </svg>
);
import { DonorAttributionJourney } from "@/components/dashboard/DonorAttributionJourney";
import { UserDonationsTable } from "@/components/dashboard/UserDonationsTable";

import { clarityUserRecordingsUrl as buildClarityUrl } from "@/lib/tracking/clarity-config";

/** Google Maps search URL from a list of optional location parts. */
function buildGoogleMapsUrl(parts: Array<string | null | undefined>): string | null {
  const q = parts
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean)
    .join(", ");
  if (!q) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

export interface ViewUserBadgeOption {
  id: string;
  name: string;
  translatedName?: string;
  color: string;
}

const ROLE_STYLE: Record<string, { label: string; cls: string }> = {
  ADMIN: { get label() { return dt("مدير"); }, cls: "bg-brand-orange text-white" },
  STAFF: { get label() { return dt("طاقم"); }, cls: "bg-brand text-white" },
  DONOR: { get label() { return dt("متبرع"); }, cls: "bg-white/15 text-white" },
};

/** One date format for the whole file (Latin digits, Istanbul): the header used to read ٢٠٢٦ beside a table reading 2026. */
const formatDateAr = (value: string | null | undefined): string => fileDate(value);

/** One label/value row inside a Card; keeps spacing consistent and dense. */
function InfoRow({
  icon: Icon,
  label,
  children,
  mono,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  label: string;
  children: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center gap-2 text-[13px] min-w-0">
      {Icon ? <Icon className="w-3.5 h-3.5 text-muted-foreground shrink-0" /> : null}
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span
        className={cn(
          "font-medium text-foreground min-w-0 flex-1 truncate text-start",
          mono && "font-mono text-xs"
        )}
      >
        {children}
      </span>
    </div>
  );
}

function StatBox({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="rounded-md border border-border bg-muted/30 px-3 py-2 min-w-0">
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Icon className="w-3.5 h-3.5" />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 break-words text-[13px] font-semibold leading-tight text-foreground sm:text-sm">
        {value}
      </div>
    </div>
  );
}

function SectionCard({
  title,
  icon: Icon,
  children,
  className,
}: {
  title?: string;
  icon?: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-md border border-border bg-muted/30 p-3", className)}>
      {title ? (
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5 mb-2">
          {Icon ? <Icon className="w-3.5 h-3.5" /> : null}
          {title}
        </h3>
      ) : null}
      {children}
    </div>
  );
}

/** Compact Clarity ID editor  hidden behind a footer popover so it stays out of the donor profile view. */
function ClaritySettingsPopover({
  userId,
  initialClarityId,
}: {
  userId: string;
  initialClarityId: string | null;
}) {
  const [input, setInput] = React.useState(initialClarityId ?? "");
  const [saved, setSaved] = React.useState<string | null>(initialClarityId);
  const [saving, setSaving] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    setInput(initialClarityId ?? "");
    setSaved(initialClarityId);
  }, [userId, initialClarityId]);

  const trimmed = input.trim();
  const dirty = trimmed !== (saved ?? "");

  const save = async () => {
    if (!dirty) return;
    setSaving(true);
    try {
      const next = trimmed.length ? trimmed : null;
      await axios.put(`/api/users/${userId}`, { clarityId: next });
      setSaved(next);
      toast.success(next ? dt("تم حفظ معرّف Clarity") : dt("تمت إزالة معرّف Clarity"));
    } catch (e) {
      const msg =
        axios.isAxiosError(e) && e.response?.data?.error
          ? String(e.response.data.error)
          : dt("تعذّر حفظ المعرّف");
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const copyId = async () => {
    if (!saved) return;
    try {
      await navigator.clipboard.writeText(saved);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard rejected  silent */
    }
  };

  return (
    <div dir={dashDir()} className="space-y-3">
      <div>
        <div className="text-sm font-semibold text-foreground">{dt("معرّف Microsoft Clarity")}</div>
        <p className="text-[11px] leading-5 text-muted-foreground mt-0.5">
          {dt("اختياري  اربط معرّفًا لمراجعة جلسات هذا المستخدم في Clarity لاحقًا.")}</p>
      </div>

      <div className="flex gap-2">
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="user-id"
          className="font-mono text-left h-8 text-xs"
          dir="ltr"
          disabled={saving}
        />
        <Button
          type="button"
          size="sm"
          onClick={save}
          disabled={saving || !dirty}
          className="h-8 gap-1.5 bg-brand hover:bg-brand/90"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
          {dt("حفظ")}</Button>
      </div>

      {saved ? (
        <div className="flex items-center gap-2 pt-1 border-t border-border">
          <button
            type="button"
            onClick={copyId}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            title={dt("نسخ المعرّف")}
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? dt("تم النسخ") : dt("نسخ")}
          </button>
          <span className="w-px h-3 bg-border" />
          <a
            href={buildClarityUrl(saved)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-brand hover:underline"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {dt("فتح Clarity")}</a>
        </div>
      ) : null}
    </div>
  );
}

type DonorBlock = { id: string; reason: string; blockedBy: string; blockedAt: string };

/**
 * Block this donor from giving, and undo it, from their own card — the owner
 * asked for it to sit beside the gateway switch rather than on a separate
 * screen, because the moment you decide someone is a problem is the moment you
 * are looking at their file.
 *
 * The copy spells out the limits of a block (lib/site-security/donor-block.ts):
 * it stops NEW donations including guest checkouts on the same e-mail or phone,
 * and it does not touch sign-in or existing recurring plans. An admin who
 * assumes otherwise would think a plan had been cancelled when it had not.
 */
function DonorBlockPopover({
  userId,
  blocked,
  onChange,
}: {
  userId: string;
  blocked: DonorBlock | null;
  onChange: (next: DonorBlock | null) => void;
}) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => { setReason(""); }, [userId, blocked?.id]);

  const fail = (e: unknown, fallback: string) =>
    toast.error(
      axios.isAxiosError(e) && e.response?.data?.error ? String(e.response.data.error) : fallback,
    );

  const block = async () => {
    if (busy || reason.trim().length < 3) return;
    setBusy(true);
    try {
      const { data } = await axios.post("/api/admin/site-security/donor-block", {
        userId,
        reason: reason.trim(),
      });
      onChange(data as DonorBlock);
      toast.success(dt("تم حظر المتبرع. يسري خلال ثوانٍ."));
    } catch (e) {
      fail(e, dt("تعذّر حظر المتبرع"));
    } finally {
      setBusy(false);
    }
  };

  const unblock = async () => {
    if (busy || !blocked) return;
    setBusy(true);
    try {
      await axios.delete("/api/admin/site-security/donor-block", {
        data: { id: blocked.id, reason: reason.trim() },
      });
      onChange(null);
      toast.success(dt("تم رفع الحظر"));
    } catch (e) {
      fail(e, dt("تعذّر رفع الحظر"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div dir={dashDir()} className="space-y-3">
      <div>
        <div className="text-sm font-semibold text-foreground">{dt("حظر من التبرع")}</div>
        <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
          {dt("يمنع أي تبرع جديد من هذا الحساب، ومن أي تبرع كزائر بنفس البريد أو الهاتف. لا يمنع تسجيل الدخول، ولا يلغي التبرعات الدورية القائمة.")}
        </p>
      </div>

      {blocked ? (
        <div className="space-y-3">
          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-[11px] leading-5 text-red-900">
            <div className="font-semibold">{dt("محظور حالياً")}</div>
            <div>{blocked.reason}</div>
            <div className="text-red-700">
              {blocked.blockedBy}
              {blocked.blockedAt
                ? ` · ${new Date(blocked.blockedAt).toLocaleString(dashIntl("ar"), { timeZone: "Europe/Istanbul" })}`
                : ""}
            </div>
          </div>
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={dt("سبب رفع الحظر (اختياري)")}
            className="h-8 text-xs"
            maxLength={300}
            disabled={busy}
          />
          <Button
            type="button"
            size="sm"
            onClick={unblock}
            disabled={busy}
            className="h-8 w-full gap-1.5 bg-emerald-600 hover:bg-emerald-600/90"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            {dt("رفع الحظر")}
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={dt("سبب الحظر (إلزامي)")}
            className="h-8 text-xs"
            maxLength={300}
            disabled={busy}
          />
          <Button
            type="button"
            size="sm"
            variant="destructive"
            onClick={block}
            disabled={busy || reason.trim().length < 3}
            className="h-8 w-full gap-1.5"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldBan className="h-3.5 w-3.5" />}
            {dt("حظر هذا المتبرع")}
          </Button>
          <p className="text-[11px] leading-5 text-muted-foreground">
            {dt("يظهر كل المحظورين في صفحة الأمان، ويمكن رفع الحظر من هنا أو من هناك.")}
          </p>
        </div>
      )}
    </div>
  );
}

export function ViewUserProfileDialog({
  open,
  user,
  badges,
  loading,
  failed,
  onOpenChange,
}: {
  /** The file could not be loaded: say why and offer another try, in place of closing silently. */
  failed?: { denied: boolean; retry: () => void } | null;
  open: boolean;
  user: UserProfileCardData | null;
  badges: ViewUserBadgeOption[];
  loading?: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { convertToCurrency } = useCurrency();
  const { data: session } = useSession();
  const viewerIsAdmin = session?.user?.role === "ADMIN";
  // Match the send buttons to what the APIs accept: email needs `templates`;
  // WhatsApp is sent from the Communication Center, which needs `messages`.
  const canSendEmail = userHasDashboardPermission(session?.user, "templates");
  const canOpenCommunication = userHasDashboardPermission(session?.user, "messages");
  const [sendDialog, setSendDialog] = React.useState<{
    open: boolean;
    channel: "email" | "whatsapp";
  }>({ open: false, channel: "email" });
  const [smartWhatsappOpen, setSmartWhatsappOpen] = React.useState(false);

  /* Whether this donor is blocked. Asked for only when an admin opens a donor's
     card, and only for that one donor, so the ordinary profile view costs the
     same as before. A failure leaves it unknown and the control simply offers
     to block — the server is the one that decides, and it refuses a duplicate
     by writing the same row again. */
  const blockUserId = viewerIsAdmin && user?.role === "DONOR" ? user.id : null;
  const [donorBlock, setDonorBlock] = React.useState<DonorBlock | null>(null);
  React.useEffect(() => {
    setDonorBlock(null);
    if (!open || !blockUserId) return;
    const controller = new AbortController();
    axios
      .get(`/api/admin/site-security/donor-block?userId=${blockUserId}`, { signal: controller.signal })
      .then(({ data }) => setDonorBlock((data?.block ?? null) as DonorBlock | null))
      .catch(() => {});
    return () => controller.abort();
  }, [open, blockUserId]);
  const [idCopied, setIdCopied] = React.useState(false);

  const formatMoney = (n: number) => {
    const r = convertToCurrency(n);
    if (r?.convertedValue != null && r?.currency) {
      const sym =
        r.currency === "USD"
          ? "$"
          : r.currency === "EUR"
            ? "€"
            : r.currency === "GBP"
              ? "£"
              : r.currency;
      const v = typeof r.convertedValue === "number" ? r.convertedValue : 0;
      return `${sym}${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
    }
    return `$${(typeof n === "number" ? n : 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  };

  // Flag + name share one resolver so they can never disagree (the legacy
  // `country` text field used to drift from `countryCode`, producing a flag of
  // one country next to the name of another).
  const resolvedCountry = user ? resolveUserCountry(user) : null;
  const mapsUrl = user
    ? buildGoogleMapsUrl([user.city, user.region, resolvedCountry?.name])
    : null;

  // `gender` is free text on the model, so normalise before picking a label or
  // an icon; `birthdate` is an ISO string, and the age beside it saves the
  // reader doing the arithmetic.
  const normalizedGender = normalizeGender(user?.gender);
  const genderIcon =
    normalizedGender === "male" ? Mars : normalizedGender === "female" ? Venus : CircleHelp;
  const birthdateLabel = formatBirthdateAr(user?.birthdate);
  const age = ageFromBirthdate(user?.birthdate);

  const copyUserId = async () => {
    if (!user?.id) return;
    try {
      await navigator.clipboard.writeText(user.id);
      setIdCopied(true);
      window.setTimeout(() => setIdCopied(false), 1500);
    } catch {
      /* silent */
    }
  };

  const roleStyle = ROLE_STYLE[user?.role ?? "DONOR"] ?? ROLE_STYLE.DONOR;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogOverlay className="fixed inset-0 bg-black/40" />
      <DialogContent
        className="fixed left-1/2 top-1/2 w-[calc(100%-2rem)] max-w-3xl max-h-[90vh] p-0 transform -translate-x-1/2 -translate-y-1/2 border border-border rounded-xl shadow-2xl bg-card overflow-hidden flex flex-col"
        {...({
          closeClassName:
            "left-3 top-3 right-auto text-white hover:text-white opacity-90 hover:opacity-100",
        } as React.ComponentProps<typeof DialogContent>)}
        dir={dashDir()}
        aria-labelledby="view-user-title-global"
      >
        {loading && (
          <>
            <DialogTitle className="sr-only">{dt("جاري تحميل ملف المستخدم")}</DialogTitle>
            <div className="p-12 flex items-center justify-center bg-background">
              <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
              <span className="ms-2 text-sm text-muted-foreground">{dt("جاري تحميل الملف…")}</span>
            </div>
          </>
        )}

        {!loading && !user && failed && (
          <>
            <DialogTitle className="sr-only">{dt("تعذّر تحميل الملف")}</DialogTitle>
            <div className="space-y-3 bg-background p-10 text-center" role="alert" data-profile-error>
              <p className="text-sm font-semibold">{failed.denied ? dt("لا تملك صلاحية فتح هذا الملف.") : dt("تعذّر تحميل الملف. تحقق من الاتصال ثم أعد المحاولة.")}</p>
              {!failed.denied && <Button type="button" variant="outline" size="sm" onClick={failed.retry}>{dt("إعادة المحاولة")}</Button>}
            </div>
          </>
        )}

        {!loading && user && (
          <>
            <DialogTitle id="view-user-title-global" className="sr-only">
              {dtx("ملف المستخدم  {0}", [user.name ?? user.email ?? user.id])}
            </DialogTitle>

            {/* ── Header ─────────────────────────────────────────────────────── */}
            <div className="bg-gradient-to-br from-slate-800 to-slate-700 text-white px-4 py-3 shrink-0">
              <div className="flex items-center gap-3 pe-9">
                <div className="w-12 h-12 rounded-full bg-white/15 flex items-center justify-center overflow-hidden shrink-0 ring-2 ring-white/10">
                  {user.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={user.image} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <UserCircle className="w-7 h-7 text-white/80" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="text-base font-bold truncate">{user.name || "—"}</h2>
                    <span
                      className={cn(
                        "px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide shrink-0",
                        roleStyle.cls
                      )}
                    >
                      {roleStyle.label}
                    </span>
                    {donorBlock ? (
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white"
                        title={donorBlock.reason}
                      >
                        <ShieldBan className="h-3 w-3" />
                        {dt("محظور")}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-white/70">
                    <span className="min-w-0 truncate">{user.email || "—"}</span>
                    {user.phone ? <span dir="ltr" className="whitespace-nowrap">{user.phone}</span> : null}
                  </p>
                </div>
              </div>
            </div>

            {/* ── Body (scrollable) ──────────────────────────────────────────── */}
            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 bg-background">
              {/* Stats strip */}
              <div className="grid grid-cols-3 gap-2">
                <StatBox
                  icon={Receipt}
                  label={dt("عدد التبرعات")}
                  value={user.totalDonationsCount ?? 0}
                />
                <StatBox
                  icon={TrendingUp}
                  label={dt("الإجمالي")}
                  value={
                    <span dir="ltr">
                      {user.totalDonatedAmountUSD != null
                        ? formatMoney(user.totalDonatedAmountUSD)
                        : "—"}
                    </span>
                  }
                />
                <StatBox
                  icon={Clock}
                  label={dt("آخر تبرع")}
                  value={user.lastDonationAt ? formatDateAr(user.lastDonationAt) : "—"}
                />
              </div>

              {/* `detailed` expands each row to a receipt/certificate preview and its message history
                  the same view the full donor file gives, so this quick look doesn't hide the donor's
                  documents behind a second trip to "الملف الكامل". */}
              <UserDonationsTable userId={user.id} formatMoney={formatMoney} detailed />
              {user.role === "DONOR" && <DonorAccountInvitation userId={user.id} />}
            {user.role === "DONOR" && <DonorContactStatus userId={user.id} />}
            {user.role === "DONOR" && viewerIsAdmin && <DonorGatewayOverride userId={user.id} />}

              {/* Two-column info */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <SectionCard title={dt("معلومات التواصل")} icon={UserCircle}>
                  <div className="space-y-1.5">
                    <InfoRow icon={Mail} label={dt("البريد")}>
                      <span title={user.email ?? undefined}>{user.email ?? "—"}</span>
                    </InfoRow>
                    <InfoRow icon={Phone} label={dt("الهاتف")}>
                      <span dir="ltr">{user.phone ?? "—"}</span>
                    </InfoRow>
                    <InfoRow icon={Globe} label={dt("الدولة")}>
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        {resolvedCountry?.code ? (
                          <ReactCountryFlag
                            countryCode={resolvedCountry.code}
                            svg
                            style={{ width: "1.05em", height: "1.05em" }}
                            title={resolvedCountry.code}
                          />
                        ) : null}
                        <span className="truncate">
                          {resolvedCountry?.name ?? "—"}
                        </span>
                      </span>
                    </InfoRow>
                    <InfoRow icon={MapPin} label={dt("الموقع")}>
                      {mapsUrl ? (
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-brand hover:underline inline-flex items-center gap-1 min-w-0"
                          title={dt("فتح في خرائط Google")}
                        >
                          <span className="truncate">
                            {[user.city, user.region].filter(Boolean).join("  ") || "—"}
                          </span>
                          <ExternalLink className="w-3 h-3 shrink-0 opacity-70" aria-hidden />
                        </a>
                      ) : (
                        <span>{[user.city, user.region].filter(Boolean).join("  ") || "—"}</span>
                      )}
                    </InfoRow>
                  </div>
                </SectionCard>

                <SectionCard title={dt("بيانات الحساب")} icon={Calendar}>
                  <div className="space-y-1.5">
                    <InfoRow icon={Languages} label={dt("اللغة")}>
                      {LOCALE_LABELS[user.preferredLang as keyof typeof LOCALE_LABELS] ?? "—"}
                    </InfoRow>
                    {/* Collected at signup, at complete-profile and inside the donation
                        dialog, but never shown to the team until now. */}
                    <InfoRow icon={genderIcon} label={dt("الجنس")}>
                      {normalizedGender ? GENDER_LABEL_AR[normalizedGender] : "—"}
                    </InfoRow>
                    <InfoRow icon={Cake} label={dt("تاريخ الميلاد")}>
                      {birthdateLabel ? (
                        <span>
                          {birthdateLabel}
                          {age !== null && (
                            <span className="text-muted-foreground"> {dtx(" · {0} سنة", [age])}</span>
                          )}
                        </span>
                      ) : (
                        "—"
                      )}
                    </InfoRow>
                    <InfoRow icon={Calendar} label={dt("التسجيل")}>
                      {formatDateAr(user.createdAt)}
                    </InfoRow>
                    <InfoRow icon={Clock} label={dt("آخر تحديث")}>
                      {formatDateAr(user.updatedAt)}
                    </InfoRow>
                    <div className="flex items-center gap-2 text-[13px] min-w-0">
                      <Hash className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      <span className="text-muted-foreground shrink-0">{dt("المعرّف")}</span>
                      <button
                        type="button"
                        onClick={copyUserId}
                        title={user.id}
                        className="font-mono text-xs text-foreground min-w-0 flex-1 truncate text-start hover:text-brand inline-flex items-center justify-end gap-1"
                      >
                        <span className="truncate" dir="ltr">{user.id}</span>
                        {idCopied ? (
                          <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                        ) : (
                          <Copy className="w-3 h-3 opacity-60 shrink-0" />
                        )}
                      </button>
                    </div>
                  </div>
                </SectionCard>
              </div>

              {/* Roles & permissions  STAFF only (admins are obvious from the header). */}
              {user.role === "STAFF" && (
                <SectionCard title={dt("الصلاحيات")}>
                  {(user.dashboardPermissions ?? []).length === 0 ? (
                    <p className="text-xs text-muted-foreground">{dt("لا توجد صلاحيات مفعّلة")}</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {(user.dashboardPermissions ?? []).map((key) => {
                        const row =
                          DASHBOARD_PERMISSION_ROWS.find((r) => r.key === key) ??
                          ACTION_PERMISSION_ROWS.find((r) => r.key === key);
                        if (!row) return null;
                        const isAction = ACTION_PERMISSION_ROWS.some((r) => r.key === key);
                        return (
                          <span
                            key={key}
                            className={cn(
                              "inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium text-white",
                              isAction ? "bg-slate-600" : "bg-brand"
                            )}
                          >
                            {row.title}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </SectionCard>
              )}

              {/* Badges */}
              {(user.badgeIds ?? []).length > 0 && (
                <SectionCard title={dt("الشارات")} icon={Award}>
                  <div className="flex flex-wrap gap-1.5">
                    {user.badgeIds.map((bid) => {
                      const badge = badges.find((b) => b.id === bid);
                      if (!badge) return null;
                      return (
                        <span
                          key={bid}
                          className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium text-white"
                          style={{ backgroundColor: badge.color }}
                        >
                          {badge.translatedName || badge.name}
                        </span>
                      );
                    })}
                  </div>
                </SectionCard>
              )}

              {/* Attribution journey */}
              {user.totalDonationsCount > 0 && user.role !== "ADMIN" && (
                <DonorAttributionJourney donorId={user.id} />
              )}
            </div>

            {/* ── Footer (sticky) ────────────────────────────────────────────── */}
            <div className="px-4 py-2.5 border-t border-border bg-card shrink-0 flex items-start justify-between gap-2">
              <div className="flex items-center">
                {viewerIsAdmin && (
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className={cn(
                          "h-8 w-8 text-muted-foreground hover:text-foreground",
                          user.clarityId && "text-brand"
                        )}
                        title={
                          user.clarityId ? dt("معرّف Clarity مرتبط") : dt("ربط معرّف Clarity (اختياري)")
                        }
                        aria-label={dt("إعدادات متقدمة")}
                      >
                        <Settings2 className="w-4 h-4" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="start" side="top" className="w-80 p-3">
                      <ClaritySettingsPopover
                        userId={user.id}
                        initialClarityId={user.clarityId}
                      />
                    </PopoverContent>
                  </Popover>
                )}
                {blockUserId && (
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className={cn(
                          "h-8 w-8 text-muted-foreground hover:text-foreground",
                          donorBlock && "text-red-600 hover:text-red-700",
                        )}
                        title={donorBlock ? dt("محظور من التبرع") : dt("حظر من التبرع")}
                        aria-label={donorBlock ? dt("محظور من التبرع") : dt("حظر من التبرع")}
                      >
                        <ShieldBan className="h-4 w-4" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="start" side="top" className="w-80 p-3">
                      <DonorBlockPopover
                        userId={blockUserId}
                        blocked={donorBlock}
                        onChange={setDonorBlock}
                      />
                    </PopoverContent>
                  </Popover>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                {user.role === "DONOR" && (
                  <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 border-brand text-brand">
                    <Link href={`/dashboard/users/donors/${user.id}`} data-open-full-file onClick={() => onOpenChange(false)}>
                      <ExternalLink className="h-3.5 w-3.5" />{dt("الملف الكامل")}
                    </Link>
                  </Button>
                )}
                {canOpenCommunication && (
                  <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
                    <Link href={`/dashboard/users/donors/${user.id}/communication`} onClick={() => onOpenChange(false)}>
                      <Clock className="h-3.5 w-3.5" />{dt("سجل المحادثات")}
                    </Link>
                  </Button>
                )}
                {canOpenCommunication && user.phone && (
                  <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
                    <Link href={`/dashboard/communication/conversations?phone=${encodeURIComponent(user.phone)}`} onClick={() => onOpenChange(false)}>
                      <MessageCircle className="h-3.5 w-3.5" />{dt("محادثة واتساب")}
                    </Link>
                  </Button>
                )}
                {canOpenCommunication && (
                  <Button
                    size="sm"
                    onClick={() => setSmartWhatsappOpen(true)}
                    disabled={!user.phone}
                    title={!user.phone ? dt("لا يوجد رقم هاتف") : dt("فتح التواصل الذكي عبر واتساب")}
                    className="h-8 gap-1.5 bg-[#25D366] hover:bg-[#25D366]/90 text-white"
                  >
                    <MessageCircle className="w-3.5 h-3.5" /> {dt("واتساب")}</Button>
                )}
                {canSendEmail && (
                  <Button
                    size="sm"
                    onClick={() => setSendDialog({ open: true, channel: "email" })}
                    disabled={!user.email}
                    title={!user.email ? dt("لا يوجد بريد إلكتروني") : undefined}
                    className="h-8 gap-1.5 bg-brand hover:bg-brand/90"
                  >
                    <Mail className="w-3.5 h-3.5" /> {dt("بريد")}</Button>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>

      {user && (
        <>
          <SendTemplateDialog
            open={sendDialog.open}
            onOpenChange={(open) => setSendDialog((prev) => ({ ...prev, open }))}
            channel={sendDialog.channel}
            target={{ kind: "user", userId: user.id }}
          />
          <SmartWhatsappDialog
            open={smartWhatsappOpen}
            onOpenChange={setSmartWhatsappOpen}
            userId={user.id}
            userName={user.name}
            phone={user.phone}
          />
        </>
      )}
    </Dialog>
  );
}

