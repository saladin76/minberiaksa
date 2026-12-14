"use client";
import { subscriptionRequestFollowUp, subscriptionRequestCopy } from "@/lib/donations/subscription-request-copy";

import { useSearchParams } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import SubscriptionRequests from "@/components/minbar/account/SubscriptionRequests";
import DonationManagementRequests from "@/components/minbar/account/DonationManagementRequests";
import { subscriptionRequestNavigationCopy } from "@/lib/donations/subscription-request-navigation-copy";
import { isSettledProfileDonation, profileDonationDate, profileDonationMatchesPeriod, successfulRecurringMonthCount } from "@/lib/minbar/profile-donation-stats";
import PaymentCards from "@/components/minbar/account/PaymentCards";
import { SubscriptionCardChange, SubscriptionCardChangeResult } from "@/components/minbar/account/SubscriptionCardChange";
import { fetchDocument, saveDocument } from "@/lib/minbar/document-download";
import { useSession, signOut } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { Toaster, toast } from "react-hot-toast";
import ReactCountryFlag from "react-country-flag";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  ChevronRight,
  HandHeart,
  Headphones,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  Phone,
  Receipt,
  Repeat,
  Settings,
  Shield,
  User,
} from "lucide-react";

import { cn } from "@/lib/utils";
import type { DonationFinancialSummary } from "@/lib/dashboard/donation-financial-summary";
import { useCurrency } from "@/context/CurrencyContext";
import EditDialog from "./_components/EditDialog";
import AvatarUploader from "./_components/AvatarUploader";
import CountryPicker, { CountryRow } from "./_components/CountryPicker";
import ChangePasswordDialog from "./_components/ChangePasswordDialog";
import ImpactCard, { ImpactCompact } from "./_components/ImpactCard";
import SupportForm from "./_components/SupportForm";

import { withLatn } from "@/lib/i18n/latn";
import { miaPath } from "@/lib/minbar/routes";
const AccountOverview = React.lazy(() => import("@/components/minbar/account/AccountOverview"));

interface DonationForProfile {
  id: string;
  amount: number;
  amountUSD?: number | null;
  totalAmount: number;
  currency: string;
  type: string;
  paymentStatus?: string | null;
  financialSummary?: DonationFinancialSummary | null;
  paymentMethod?: string | null;
  paidAt?: string | null;
  status: string | null;
  subscriptionId?: string | null;
  billingReason?: string | null;
  subscriptionProvider?: string | null;
  /** DAILY | FRIDAY | MONTHLY on a plan; null on a one-time gift. */
  frequency?: string | null;
  nextBillingDate?: string | null;
  planAmount?: number | null;
  createdAt: string;
  subscriptionStartedAt?: string;
  teamSupport?: number;
  fees?: number;
  coverFees?: boolean;
  items: Array<{
    id: string;
    amount: number;
    amountUSD?: number | null;
    campaignId: string;
    shareCount?: number | null;
    campaign?: { title?: string; images?: string[] };
  }>;
  [key: string]: unknown;
}

interface UserProfile {
  id?: string;
  name?: string | null;
  email?: string | null;
  image?: string | null;
  country?: string | null;
  countryCode?: string | null;
  countryName?: string | null;
  region?: string | null;
  city?: string | null;
  phone?: string | null;
  birthdate?: string | null;
  gender?: string | null;
  emailNotifications?: boolean;
  smsNotifications?: boolean;
  hasPassword?: boolean;
  /** Filled server-side: true if user.password is set */
  password?: string | null;
  // Impact stats from GET /api/users/[id]
  totalDonationsCount?: number;
  totalDonatedAmountUSD?: number;
  currentMonthlyMrrUSD?: number;
  activeSubscriptionsCount?: number;
  supportedCampaignsCount?: number;
  streakMonths?: number;
  badgeIds?: string[];
  lastDonationAt?: string | null;
  donations?: DonationForProfile[];
  [key: string]: unknown;
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  TRY: "₺",
  SAR: "ر.س",
  AED: "د.إ",
};

function formatDonationAmount(amount: number, currency: string = "USD") {
  const sym = CURRENCY_SYMBOLS[currency] || currency + " ";
  const value = typeof amount === "number" ? amount : 0;
  const formatted = value.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  return `${sym}${formatted}`;
}

function donationPaymentChargeStatus(d: Pick<DonationForProfile, "paymentStatus">) {
  return String(d.paymentStatus ?? "").toUpperCase();
}

function donationReceiptAllowed(d: Pick<DonationForProfile, "paymentStatus">) {
  return donationPaymentChargeStatus(d) === "PAID";
}

function profileSubscriptionRows(user: UserProfile): DonationForProfile[] {
  const plans = new Map<string, DonationForProfile>();
  for (const donation of user.donations ?? []) {
    if (donation.type !== "MONTHLY" || !donation.subscriptionId) continue;
    const existing = plans.get(donation.subscriptionId);
    const started = existing?.subscriptionStartedAt ?? donation.createdAt;
    const earliest = Date.parse(donation.createdAt) < Date.parse(started) ? donation.createdAt : started;
    if (!existing || Date.parse(donation.createdAt) > Date.parse(existing.createdAt)) {
      plans.set(donation.subscriptionId, { ...donation, subscriptionStartedAt: earliest });
    } else existing.subscriptionStartedAt = earliest;
  }
  return [...plans.values()].sort((a, b) => Date.parse(b.subscriptionStartedAt ?? b.createdAt) - Date.parse(a.subscriptionStartedAt ?? a.createdAt));
}

const ProfilePage = () => {
  const t = useTranslations("Profile");
  /* The plan's cadence label  the same `common.freq*` strings the cart uses. */
  const searchParams = useSearchParams();
  const tCommon = useTranslations("common");
  // A Ramadan schedule is not a monthly plan; it used to be labelled as one (review, 2026-12-08).
  const tRamadan = useTranslations("ramadan");
  const cardCopy = useTranslations("ProfileCardUpdate");
  const tSystem = useTranslations("system");
  /* A plan the scheduler could not charge needs its own words, not "cancelled". */
  const tRecurring = useTranslations("Recurring");
  const { data: session, status: sessionStatus } = useSession();
  const locale = useLocale();
  const isRtl = locale === "ar";
  const { convertToCurrency } = useCurrency();

  const navigationItems = [
    { id: "overview", label: subscriptionRequestFollowUp(locale)[11], icon: Receipt, description: t("nav.donationsDesc") },
    { id: "account", label: t("nav.myinfo"), icon: User, description: t("nav.accountDesc") },
    { id: "donations", label: t("nav.donations"), icon: HandHeart, description: t("nav.donationsDesc") },
    { id: "subscriptions", label: t("nav.subscriptions"), icon: Repeat, description: t("subscriptions.settingsTableTitle") },
    { id: "ramadan", label: tRamadan("title"), icon: Calendar, description: tRamadan("introTitle") },
    { id: "cards", label: cardCopy("cardsTitle"), icon: CreditCard, description: cardCopy("cardsNavDescription") },
    { id: "requests", label: subscriptionRequestNavigationCopy(locale).title, icon: ClipboardList, description: subscriptionRequestNavigationCopy(locale).description },
    { id: "settings", label: t("nav.settings"), icon: Settings, description: t("nav.settingsDesc") },
    { id: "support", label: t("nav.support"), icon: Headphones, description: t("nav.supportDesc") },
  ];

  const [user, setUser] = useState<UserProfile | null>(null);
  // Whether the public Ramadan scheduling page is actually open to a non-admin donor right now
  // (/api/ramadan/status): the "ramadan" tab's invite card must not link there while the service
  // is off, since that page 404s for anyone but an admin (review, 2026-12-14).
  const [ramadanEnabled, setRamadanEnabled] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState("donations");
  const [focusedSubscriptionId, setFocusedSubscriptionId] = useState("");
  const focusedSubscription = useRef("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [selectedPeriod, setSelectedPeriod] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState<"all" | "PAID" | "FAILED">("all");
  // Recurring donations mixed every frequency in one list (owner, 2026-12-12: "قولتلك
  // اعمل في الاعلي تبويبات خاصة بـ التبرع الدوري تفصل فيها اليومي عن الشهري عن كل جمعة").
  const [recurringFrequencyFilter, setRecurringFrequencyFilter] = useState<"all" | "DAILY" | "FRIDAY" | "MONTHLY">("all");
  const [isDownloading, setIsDownloading] = useState<string | null>(null);
  const [subscriptionSettingsDonation, setSubscriptionSettingsDonation] =
    useState<DonationForProfile | null>(null);
  const [countryPickerOpen, setCountryPickerOpen] = useState(false);
  const [savingNotifications, setSavingNotifications] = useState<"email" | "sms" | null>(null);

  const id = session?.user?.id;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(searchParams.toString());
    const tabParam = params.get("tab");
    setFocusedSubscriptionId(params.get("subscriptionId") || "");
    if (tabParam && navigationItems.some((item) => item.id === tabParam)) {
      setActiveTab(tabParam);
    } else setActiveTab("donations");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    if (sessionStatus === "unauthenticated") window.location.replace(`/${locale}/auth/signin?callbackUrl=${encodeURIComponent(`/${locale}/profile?${searchParams.toString() || "tab=donations"}`)}`);
  }, [sessionStatus, locale, searchParams]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await axios.get(`/api/users/${id}`);
        if (!cancelled) setUser(res.data.user as UserProfile);
      } catch {
        if (!cancelled) setError(t("misc.failedToFetchUser"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, t]);

  useEffect(() => {
    if (activeTab !== "ramadan" || ramadanEnabled !== null) return;
    const controller = new AbortController();
    fetch("/api/ramadan/status", { signal: controller.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (!controller.signal.aborted) setRamadanEnabled(Boolean(data?.enabled)); })
      .catch(() => { if (!controller.signal.aborted) setRamadanEnabled(false); });
    return () => controller.abort();
  }, [activeTab, ramadanEnabled]);

  useEffect(() => {
    if (!user || activeTab !== "subscriptions" || !focusedSubscriptionId) { focusedSubscription.current = ""; return; }
    if (focusedSubscription.current === focusedSubscriptionId) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(`profile-subscription-${focusedSubscriptionId}`);
      if (target) { target.scrollIntoView({ block: "start", behavior: "instant" }); target.focus({ preventScroll: true }); focusedSubscription.current = focusedSubscriptionId; }
    });
    return () => cancelAnimationFrame(frame);
  }, [user, activeTab, focusedSubscriptionId]);

  const handleTabChange = (tab: string) => {
    if (!navigationItems.some((item) => item.id === tab)) return;
    setActiveTab(tab);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab);
    window.history.replaceState(window.history.state, "", url);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const handleLogout = async () => {
    await signOut({ callbackUrl: "/" });
  };

  const handleUpdateField = async (field: string, value: string) => {
    if (!id) return;
    try {
      await axios.put(`/api/users/${id}`, { [field]: value });
      setUser((prev) => {
        if (!prev) return prev;
        const next = { ...prev, [field]: value } as UserProfile;
        if (field === "countryName") next.country = value;
        return next;
      });
      toast.success(t("toast.updateSuccess"));
    } catch {
      toast.error(t("toast.updateFailed"));
    }
  };

  const handleCountrySelect = async (countryCode: string, countryName: string) => {
    if (!id) return;
    try {
      await axios.put(`/api/users/${id}`, { countryCode, countryName });
      setUser((prev) =>
        prev ? { ...prev, countryCode, countryName, country: countryName } : prev
      );
      toast.success(t("toast.updateSuccess"));
      setCountryPickerOpen(false);
    } catch {
      toast.error(t("toast.updateFailed"));
    }
  };

  const handleNotificationToggle = async (kind: "email" | "sms", value: boolean) => {
    if (!id) return;
    setSavingNotifications(kind);
    try {
      const field = kind === "email" ? "emailNotifications" : "smsNotifications";
      await axios.put(`/api/users/${id}`, { [field]: value });
      setUser((prev) => (prev ? { ...prev, [field]: value } : prev));
      toast.success(t("toast.notificationsUpdated"));
    } catch {
      toast.error(t("toast.updateFailed"));
    } finally {
      setSavingNotifications(null);
    }
  };

  // ─────────────────────────── donations / subscriptions ───────────────────

  const downloadReceipt = async (donationId: string) => {
    saveDocument(await fetchDocument(`/api/receipts/${encodeURIComponent(donationId)}`, `receipt-${donationId.slice(-8)}.pdf`));
  };
  const handleDownload = async (donationId: string) => {
    setIsDownloading(donationId);
    try {
      await downloadReceipt(donationId);
      toast.success(t("toast.receiptDownloadSuccess"));
    } catch { toast.error(t("toast.receiptDownloadFailed")); }
    finally { setIsDownloading(null); }
  };

  const handleDownloadAll = async (donations: DonationForProfile[]) => {
    setIsDownloading("all");
    let failed = 0;
    try {
      for (const donation of donations) {
        try { await downloadReceipt(donation.id); } catch { failed++; }
      }
      if (failed) toast.error(t("toast.allReceiptsDownloadFailed"));
      else toast.success(t("toast.allReceiptsDownloadSuccess"));
    } finally { setIsDownloading(null); }
  };

  // ────────────────────────────── render helpers ───────────────────────────

  const renderAccount = (u: UserProfile) => (
    <div className="space-y-6">
      {/* Profile header */}
      <Card className="p-6 sm:p-8 bg-gradient-to-br from-[#A5243D]/5 via-white to-[#A5243D]/5 border-[#A5243D]/15">
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6">
          {id && (
            <AvatarUploader
              userId={id}
              image={u.image}
              name={u.name}
              email={u.email}
              onUpdated={(nextImage) =>
                setUser((prev) => (prev ? { ...prev, image: nextImage } : prev))
              }
              size="xl"
            />
          )}
          <div className="text-center sm:text-start flex-1 min-w-0">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
              <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 truncate">
                {u.name || t("account.namePlaceholder")}
              </h2>
              <Badge
                variant="secondary"
                className="bg-[#A5243D]/10 text-[#A5243D] border-[#A5243D]/20 gap-1"
              >
                <CheckCircle2 className="w-3 h-3" />
                {t("account.verified")}
              </Badge>
            </div>
            <p className="text-gray-600 mt-1.5 truncate">{u.email}</p>
            {(u.countryName || u.city) && (
              <p className="mt-2 text-sm text-gray-500 inline-flex items-center gap-2 flex-wrap justify-center sm:justify-start">
                {u.countryCode && /^[A-Za-z]{2}$/.test(u.countryCode) && (
                  <ReactCountryFlag
                    countryCode={u.countryCode.toUpperCase()}
                    svg
                    style={{ width: "1.1em", height: "1.1em" }}
                  />
                )}
                {[u.city, u.region, u.countryName ?? u.country].filter(Boolean).join(" • ")}
              </p>
            )}
          </div>
        </div>
      </Card>

      {/* Impact summary */}
      <ImpactCard
        totalDonationsCount={u.totalDonationsCount}
        totalDonatedAmountUSD={u.totalDonatedAmountUSD}
        currentMonthlyMrrUSD={u.currentMonthlyMrrUSD}
        activeSubscriptionsCount={u.activeSubscriptionsCount}
        supportedCampaignsCount={u.supportedCampaignsCount}
        streakMonths={u.streakMonths}
        badgesCount={u.badgeIds?.length ?? 0}
        lastDonationAt={u.lastDonationAt ?? null}
        locale={locale}
      />

      {/* Personal info */}
      <section>
        <h3 className="text-lg font-semibold text-gray-900 mb-3 flex items-center gap-2">
          <User className="w-5 h-5 text-[#A5243D]" />
          {t("account.personalInfo")}
        </h3>
        <Card className="divide-y divide-gray-100 overflow-hidden">
          <EditDialog
            title={t("account.name")}
            value={u.name ?? ""}
            onSave={(value) => handleUpdateField("name", value)}
            icon={User}
          />
          <EditDialog
            title={t("account.email")}
            value={u.email ?? ""}
            onSave={(value) => handleUpdateField("email", value)}
            type="email"
            icon={Mail}
          />
          <EditDialog
            title={t("account.phone")}
            value={u.phone ?? ""}
            onSave={(value) => handleUpdateField("phone", value)}
            type="tel"
            icon={Phone}
          />
          <EditDialog
            title={t("account.birthdate")}
            value={u.birthdate ?? ""}
            onSave={(value) => handleUpdateField("birthdate", value)}
            type="date"
            icon={Calendar}
          />
          <EditDialog
            title={t("account.gender")}
            value={u.gender ?? ""}
            onSave={(value) => handleUpdateField("gender", value)}
            icon={User}
          />
        </Card>
      </section>

      {/* Address */}
      <section>
        <h3 className="text-lg font-semibold text-gray-900 mb-3 flex items-center gap-2">
          <MapPin className="w-5 h-5 text-[#A5243D]" />
          {t("account.addressTitle")}
        </h3>
        <Card className="divide-y divide-gray-100 overflow-hidden">
          <CountryRow
            countryCode={u.countryCode}
            countryName={u.countryName ?? u.country}
            onClick={() => setCountryPickerOpen(true)}
          />
          <EditDialog
            title={t("account.region")}
            value={u.region ?? ""}
            onSave={(value) => handleUpdateField("region", value)}
            icon={MapPin}
          />
          <EditDialog
            title={t("account.city")}
            value={u.city ?? ""}
            onSave={(value) => handleUpdateField("city", value)}
            icon={MapPin}
          />
        </Card>
      </section>
    </div>
  );

  const renderSettings = (u: UserProfile) => {
    const hasPassword = Boolean(u.password) || Boolean(u.hasPassword);
    return (
      <div className="space-y-6">
        {/* Security */}
        <section>
          <h3 className="text-lg font-semibold text-gray-900 mb-3 flex items-center gap-2">
            <Shield className="w-5 h-5 text-[#A5243D]" />
            {t("settings.securityTitle")}
          </h3>
          <Card className="p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h4 className="font-medium text-gray-900">{t("password.label")}</h4>
                <p className="text-sm text-gray-500 mt-1">
                  {hasPassword ? t("password.descSet") : t("password.descUnset")}
                </p>
              </div>
              {id && <ChangePasswordDialog userId={id} hasPassword={hasPassword} />}
            </div>
          </Card>
        </section>

        {/* Notifications */}
        <section>
          <h3 className="text-lg font-semibold text-gray-900 mb-3 flex items-center gap-2">
            <Bell className="w-5 h-5 text-[#A5243D]" />
            {t("settings.notifications")}
          </h3>
          <Card className="divide-y divide-gray-100">
            <div className="flex items-center justify-between gap-4 p-5">
              <div className="flex-1">
                <h4 className="font-medium text-gray-900 flex items-center gap-2">
                  <Mail className="w-4 h-4 text-gray-400" />
                  {t("settings.emailNotifications")}
                </h4>
                <p className="text-sm text-gray-500 mt-1">{t("settings.emailNotificationsDesc")}</p>
              </div>
              <div className="flex items-center gap-2">
                {savingNotifications === "email" && (
                  <Loader2 className="w-4 h-4 animate-spin text-gray-400" />
                )}
                <Switch
                  checked={u.emailNotifications ?? true}
                  onCheckedChange={(value) => handleNotificationToggle("email", value)}
                  disabled={savingNotifications === "email"}
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-4 p-5">
              <div className="flex-1">
                <h4 className="font-medium text-gray-900 flex items-center gap-2">
                  <Phone className="w-4 h-4 text-gray-400" />
                  {t("settings.smsNotifications")}
                </h4>
                <p className="text-sm text-gray-500 mt-1">{t("settings.smsNotificationsDesc")}</p>
              </div>
              <div className="flex items-center gap-2">
                {savingNotifications === "sms" && (
                  <Loader2 className="w-4 h-4 animate-spin text-gray-400" />
                )}
                <Switch
                  checked={u.smsNotifications ?? true}
                  onCheckedChange={(value) => handleNotificationToggle("sms", value)}
                  disabled={savingNotifications === "sms"}
                />
              </div>
            </div>
          </Card>
        </section>
      </div>
    );
  };

  const emptyTable = (message: string) => (
    <div className="flex flex-col items-center justify-center py-12 text-gray-500">
      <Receipt className="w-12 h-12 mb-3 text-[#A5243D] opacity-60" />
      <p className="text-sm font-medium text-center px-4">{message}</p>
    </div>
  );

  const renderDonations = (u: UserProfile) => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const now = new Date();
    const matchesPeriod = (donation: DonationForProfile) => profileDonationMatchesPeriod(donation, selectedPeriod, now, timeZone);

    const donationsInPeriod = u.donations?.filter(matchesPeriod) ?? [];
    const isSuccessfulCharge = (d: DonationForProfile) => isSettledProfileDonation(d);
    const successfulInPeriod = donationsInPeriod.filter(isSuccessfulCharge);
    const forReceiptDownload = successfulInPeriod;

    const filteredHistory = donationsInPeriod.filter((d) => {
      if (paymentFilter === "all") return true;
      return donationPaymentChargeStatus(d) === paymentFilter;
    }).sort((a, b) => (profileDonationDate(b)?.getTime() ?? 0) - (profileDonationDate(a)?.getTime() ?? 0));

    const totalHistoryUSD =
      successfulInPeriod.reduce(
        (sum: number, d) => sum + (d.amountUSD ?? d.totalAmount),
        0
      ) || 0;
    const totalAmountConverted = convertToCurrency(totalHistoryUSD);
    const totalDisplayValue =
      totalAmountConverted?.convertedValue != null && totalAmountConverted?.currency
        ? totalAmountConverted.convertedValue
        : totalHistoryUSD;
    const totalDisplayCurrency = totalAmountConverted?.currency ?? "USD";
    const totalDisplaySymbol =
      CURRENCY_SYMBOLS[totalDisplayCurrency] || totalDisplayCurrency + " ";
    const totalDisplayFormatted =
      typeof totalDisplayValue === "number"
        ? totalDisplayValue.toLocaleString(undefined, {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
          })
        : "0";

    const recurringMonths = successfulRecurringMonthCount(donationsInPeriod, timeZone);
    const campaignCount = new Set(
      (u.donations ?? [])
        .filter(isSuccessfulCharge)
        .flatMap((d) => d.items?.map((i) => i.campaignId) ?? [])
    ).size;

    const formatCampaignCell = (d: DonationForProfile) => {
      const items = d.items ?? [];
      if (items.length === 0) return t("donations.noCampaignTitle");
      return items
        .map((item) => {
          const title = item.campaign?.title?.trim() || t("donations.noCampaignTitle");
          const shares =
            item.shareCount != null && item.shareCount > 0
              ? ` (${t("donations.sharesCount", { count: item.shareCount })})`
              : "";
          return `${title}${shares}`;
        })
        .join(" · ");
    };

    return (
      <div className="space-y-6">
        {/* mini stat row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card className="p-5 bg-gradient-to-br from-[#A5243D]/8 to-white border-[#A5243D]/20">
            <p className="text-xs font-semibold text-[#A5243D] uppercase tracking-wider">
              {t("donations.totalInPeriodTitle")}
            </p>
            <p className="text-2xl font-bold text-gray-900 mt-2">
              {totalDisplaySymbol}
              {totalDisplayFormatted}
            </p>
            <p className="text-xs text-gray-600 mt-1">
              {t("donations.successfulPaymentsInPeriod", { count: successfulInPeriod.length })}
            </p>
          </Card>
          <Card role="group" aria-labelledby="profile-recurring-months-title" className="p-5 bg-gradient-to-br from-[#A5243D]/8 to-white border-[#D8AA55]/20">
            <p id="profile-recurring-months-title" className="text-xs font-semibold text-[#D8AA55] uppercase tracking-wider">
              {t("donations.recurringGivingMonths")}
            </p>
            <p className="text-2xl font-bold text-gray-900 mt-2">{recurringMonths}</p>
            <p className="text-xs text-gray-600 mt-1">{t("donations.recurringGivingMonthsHint")}</p>
          </Card>
          <Card className="p-5 bg-gradient-to-br from-emerald-50 to-white border-emerald-200">
            <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">
              {t("donations.supportedCampaigns")}
            </p>
            <p className="text-2xl font-bold text-gray-900 mt-2">{campaignCount}</p>
            <p className="text-xs text-gray-600 mt-1">{t("donations.campaign")}</p>
          </Card>
        </div>

        {/* filters */}
        <Card className="p-4">
          <div className="flex flex-col xl:flex-row xl:items-end xl:justify-between gap-4">
            <div className="flex flex-col sm:flex-row flex-wrap gap-3">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">
                  {t("donations.timePeriod")}
                </p>
                <Select value={selectedPeriod} onValueChange={setSelectedPeriod}>
                  <SelectTrigger aria-label={t("donations.timePeriod")} className="w-full sm:w-[200px]">
                    <SelectValue placeholder={t("donations.timePeriod")} />
                  </SelectTrigger>
                  <SelectContent className="z-[300]">
                    <SelectItem value="all">{t("donations.allPeriods")}</SelectItem>
                    <SelectItem value="month">{t("donations.thisMonth")}</SelectItem>
                    <SelectItem value="year">{t("donations.thisYear")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">
                  {t("donations.filterByPayment")}
                </p>
                <Select
                  value={paymentFilter}
                  onValueChange={(v) => setPaymentFilter(v as "all" | "PAID" | "FAILED")}
                >
                  <SelectTrigger className="w-full sm:w-[200px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="z-[300]">
                    <SelectItem value="all">{t("donations.filterPaymentAll")}</SelectItem>
                    <SelectItem value="PAID">{t("donations.filterPaymentPaid")}</SelectItem>
                    <SelectItem value="FAILED">{t("donations.filterPaymentFailed")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex flex-col items-stretch sm:items-end gap-1.5 shrink-0">
              <Button
                variant="outline"
                onClick={() => handleDownloadAll(forReceiptDownload)}
                disabled={isDownloading !== null || forReceiptDownload.length === 0}
                className="gap-2 border-[#A5243D] text-[#A5243D] hover:bg-[#A5243D]/5"
              >
                {isDownloading === "all" ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Receipt className="w-4 h-4" />
                )}
                {t("receipts.downloadAllPdf", { count: forReceiptDownload.length })}
              </Button>
              <p className="text-xs text-gray-500 max-w-xs sm:text-right leading-snug">
                {t("receipts.downloadAllHint")}
              </p>
            </div>
          </div>
        </Card>

        {/* history */}
        <section>
          <div className="mb-3">
            <h3 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
              <HandHeart className="w-5 h-5 text-[#A5243D]" />
              {t("donations.historyTableTitle")}
            </h3>
            <p className="text-sm text-gray-600 mt-1 max-w-3xl">
              {t("donations.historyTableSubtitle")}
            </p>
          </div>
          <Card className="overflow-hidden border-gray-200 shadow-sm">
            {filteredHistory.length === 0 ? (
              emptyTable(
                donationsInPeriod.length === 0
                  ? t("donations.emptyHistoryList")
                  : t("donations.emptyHistoryFiltered")
              )
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-sm md:min-w-0" dir={isRtl ? "rtl" : "ltr"}>
                  <thead className="bg-gray-50 border-b border-gray-200">
                    <tr>
                      <th
                        className={cn(
                          "font-semibold text-gray-800 py-3 px-3",
                          isRtl ? "text-right" : "text-left"
                        )}
                      >
                        {t("donations.date")}
                      </th>
                      <th
                        className={cn(
                          "font-semibold text-gray-800 py-3 px-3",
                          isRtl ? "text-right" : "text-left"
                        )}
                      >
                        {t("donations.campaignsColumn")}
                      </th>
                      <th
                        className={cn(
                          "font-semibold text-gray-800 py-3 px-3 w-28",
                          isRtl ? "text-right" : "text-left"
                        )}
                      >
                        {t("donations.baseAmount")}
                      </th>
                      <th
                        className={cn(
                          "font-semibold text-gray-800 py-3 px-3 w-28",
                          isRtl ? "text-right" : "text-left"
                        )}
                      >
                        {t("donations.teamSupport")}
                      </th>
                      <th
                        className={cn(
                          "font-semibold text-gray-800 py-3 px-3 w-24",
                          isRtl ? "text-right" : "text-left"
                        )}
                      >
                        {t("donations.transactionFees")}
                      </th>
                      <th
                        className={cn(
                          "font-semibold text-gray-800 py-3 px-3 w-20",
                          isRtl ? "text-left" : "text-right"
                        )}
                      >
                        {t("donations.receipt")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {filteredHistory
                      .filter((d) => donationPaymentChargeStatus(d) === "PAID")
                      .map((donation) => {
                        const team = donation.teamSupport ?? 0;
                        const fees = donation.fees ?? 0;
                        const base = donation.amount ?? 0;
                        return (
                          <tr key={donation.id} className="hover:bg-slate-50 transition-colors">
                            <td className="py-3 px-3 text-gray-600 whitespace-nowrap">
                              {profileDonationDate(donation)?.toLocaleDateString(withLatn(locale),
                                { day: "numeric", month: "short", year: "numeric" }
                              ) ?? "—"}
                            </td>
                            <td className="py-3 px-3 text-gray-800">
                              <p className="truncate font-medium" title={formatCampaignCell(donation)}>
                                {formatCampaignCell(donation)}
                              </p>
                              {donation.financialSummary && donation.financialSummary.state !== "PAID" ? <div className="mt-1 space-y-1 text-xs text-violet-800">
                                <p>{t(`donations.financial.${donation.financialSummary.state}`)}</p>
                                {donation.financialSummary.returnedMinor != null && donation.financialSummary.remainingMinor != null && donation.financialSummary.currency ? <p className="text-gray-500">{t("donations.financial.balance", {
                                  returned: formatDonationAmount(donation.financialSummary.returnedMinor / 100, donation.financialSummary.currency),
                                  remaining: formatDonationAmount(donation.financialSummary.remainingMinor / 100, donation.financialSummary.currency),
                                })}</p> : null}
                              </div> : null}
                            </td>
                            <td className="py-3 px-3 text-gray-700">
                              {formatDonationAmount(base, donation.currency)}
                            </td>
                            <td className="py-3 px-3 text-gray-700">
                              {team > 0 ? formatDonationAmount(team, donation.currency) : "—"}
                            </td>
                            <td className="py-3 px-3 text-gray-700">
                              {fees > 0 ? formatDonationAmount(fees, donation.currency) : "—"}
                            </td>
                            <td
                              className={cn("py-3 px-3", isRtl ? "text-left" : "text-right")}
                            >
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 w-8 p-0 text-[#A5243D] hover:bg-[#A5243D]/10"
                                onClick={() => handleDownload(donation.id)}
                                disabled={isDownloading === donation.id}
                              >
                                {isDownloading === donation.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Receipt className="w-4 h-4" />
                                )}
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </section>
      </div>
    );
  };

  const renderSubscriptions = (u: UserProfile) => {
    // Ramadan schedules are their own thing, never mixed with recurring plans (owner, 2026-12-08).
    const allRows = profileSubscriptionRows(u);
    const recurringRows = allRows.filter((d) => d.frequency !== "RAMADAN"), ramadanRows = allRows.filter((d) => d.frequency === "RAMADAN");
    // Owner, 2026-12-12: separate the daily / monthly / Friday recurring donations with tabs
    // instead of one mixed list. Counts per frequency so a donor sees at a glance which has
    // anything in it before picking a tab (an empty "كل جمعة" tab with no count looks broken).
    const recurringByFrequency = {
      DAILY: recurringRows.filter((d) => d.frequency === "DAILY"),
      FRIDAY: recurringRows.filter((d) => d.frequency === "FRIDAY"),
      MONTHLY: recurringRows.filter((d) => d.frequency === "MONTHLY"),
    } as const;
    const visibleRecurringRows = recurringFrequencyFilter === "all" ? recurringRows : recurringByFrequency[recurringFrequencyFilter];
    const frequencyTabs = [
      { id: "all" as const, label: t("donations.all"), count: recurringRows.length },
      { id: "DAILY" as const, label: tCommon("freqDaily"), count: recurringByFrequency.DAILY.length },
      { id: "MONTHLY" as const, label: tCommon("freqMonthly"), count: recurringByFrequency.MONTHLY.length },
      { id: "FRIDAY" as const, label: tCommon("freqFriday"), count: recurringByFrequency.FRIDAY.length },
    ];

    const statusLabel = (d: DonationForProfile) => {
      if (d.status === "ACTIVE") return t("subscriptions.active");
      if (d.status === "PAUSED") return t("subscriptions.paused");
      if (d.status === "PAYMENT_FAILED") return tRecurring("subscriptionPaymentFailed");
      return t("subscriptions.cancelled");
    };

    const subscriptionCampaignsLine = (d: DonationForProfile) =>
      d.items?.map((item) => item.campaign?.title).filter(Boolean).join(" · ") || "—";

    const formatBillingDate = (iso?: string | null) =>
      iso
        ? new Date(iso).toLocaleDateString(withLatn(locale))
        : t("subscriptions.noDate");

    const renderSubscriptionRow = (donation: (typeof allRows)[number]) => (
      <div
        key={donation.subscriptionId ?? donation.id}
        id={`profile-subscription-${donation.subscriptionId}`}
        tabIndex={-1}
        className={cn("scroll-mt-28 p-4 sm:p-5 hover:bg-gray-50/60 transition-colors", donation.subscriptionId === focusedSubscriptionId && "bg-[#A5243D]/5 ring-2 ring-inset ring-[#A5243D]/30")}
      >
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xl font-bold text-gray-900">
                {formatDonationAmount(donation.planAmount ?? donation.totalAmount, donation.currency)}
              </p>
              <span className="text-sm text-gray-500">{donation.frequency === "RAMADAN" ? tRamadan("title") : tCommon(donation.frequency === "DAILY" ? "freqDaily" : donation.frequency === "FRIDAY" ? "freqFriday" : "freqMonthly")}</span>
              <Badge
                variant="outline"
                className={
                  donation.status === "ACTIVE"
                    ? "border-green-300 bg-green-50 text-green-700"
                    : donation.status === "PAUSED"
                    ? "border-amber-300 bg-amber-50 text-amber-700"
                    : "border-gray-300 text-gray-600"
                }
              >
                {statusLabel(donation)}
              </Badge>
            </div>
            <div className="mt-1.5 text-sm text-gray-600 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                {t("subscriptions.sinceDate")}:{" "}
                <span className="text-gray-800">
                  {new Date(
                    donation.subscriptionStartedAt ?? donation.createdAt
                  ).toLocaleDateString(withLatn(locale))}
                </span>
              </span>
              <span className="text-gray-800 font-medium">
                {donation.frequency === "DAILY"
                  ? tCommon("freqDaily")
                  : donation.frequency === "FRIDAY"
                    ? tCommon("freqFriday")
                    : tCommon("freqMonthly")}
              </span>
              <span>
                {t("donations.nextBillingDate")}:{" "}
                <span className="text-gray-800">
                  {formatBillingDate(donation.nextBillingDate)}
                </span>
              </span>
            </div>
            {subscriptionCampaignsLine(donation) !== "—" && (
              <p className="mt-2 text-sm text-gray-600 line-clamp-2">
                {subscriptionCampaignsLine(donation)}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 lg:justify-end shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleDownload(donation.id)}
              disabled={
                isDownloading === donation.id || !donationReceiptAllowed(donation)
              }
              className="gap-1 border-[#A5243D]/40 text-[#A5243D] hover:bg-[#A5243D]/10"
            >
              {isDownloading === donation.id ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Receipt className="w-4 h-4" />
              )}
              {t("receipts.downloadPdfShort")}
            </Button>
            {donation.status !== "CANCELLED" && (
              <Button
                variant="default"
                size="sm"
                className="bg-[#A5243D] hover:bg-[#7D1830]"
                onClick={() => setSubscriptionSettingsDonation(donation)}
              >
                <Settings className="w-4 h-4 mr-1.5" />
                {t("subscriptions.manage")}
              </Button>
            )}
          </div>
        </div>
      </div>
    );

    const block = (subscriptionRows: typeof allRows, title: string) => (
      <section>
        <h3 className="text-lg font-semibold text-gray-900 mb-3 flex items-center gap-2">
          <Repeat className="w-5 h-5 text-[#A5243D]" />
          {title}
        </h3>
        <Card className="overflow-hidden">
          {subscriptionRows.length === 0 ? (
            emptyTable(t("subscriptions.emptySubscriptionsList"))
          ) : (
            <div className="divide-y divide-gray-100">
              {subscriptionRows.map((donation) => renderSubscriptionRow(donation))}
            </div>
          )}
        </Card>
      </section>
    );
    return (
      <>
        <section>
          <h3 className="text-lg font-semibold text-gray-900 mb-3 flex items-center gap-2">
            <Repeat className="w-5 h-5 text-[#A5243D]" />
            {t("subscriptions.settingsTableTitle")}
          </h3>
          <Tabs dir={isRtl ? "rtl" : "ltr"} value={recurringFrequencyFilter} onValueChange={(v) => setRecurringFrequencyFilter(v as "all" | "DAILY" | "FRIDAY" | "MONTHLY")} className="mb-4">
            <TabsList className="flex w-full flex-nowrap justify-start gap-1 overflow-x-auto h-auto p-1 bg-[#A5243D]/10 rounded-xl [scrollbar-width:none]">
              {frequencyTabs.map((item) => (
                <TabsTrigger
                  key={item.id}
                  value={item.id}
                  className="shrink-0 rounded-lg px-3.5 py-2 text-sm font-medium text-gray-600 data-[state=active]:bg-white data-[state=active]:text-[#A5243D] data-[state=active]:shadow-sm"
                >
                  {item.label}
                  <span className="ms-1.5 text-xs text-gray-400">({item.count})</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Card className="overflow-hidden">
            {visibleRecurringRows.length === 0 ? emptyTable(t("subscriptions.emptySubscriptionsList")) : (
              <div className="divide-y divide-gray-100">
                {visibleRecurringRows.map((donation) => renderSubscriptionRow(donation))}
              </div>
            )}
          </Card>
        </section>
        {ramadanRows.length > 0 && <div className="mt-8" data-ramadan-schedules>{block(ramadanRows, tRamadan("title"))}</div>}
      </>
    );
  };

  // Its own sidebar section, shown to every signed-in donor (owner, 2026-12-14): unlike the
  // Ramadan block folded into "subscriptions" above, this one is reachable without already having
  // a plan, and invites a donor with none to start one.
  const renderRamadan = (u: UserProfile) => {
    const ramadanRows = profileSubscriptionRows(u).filter((d) => d.frequency === "RAMADAN");
    const active = ramadanRows.find((d) => d.status === "ACTIVE") ?? ramadanRows[0];
    const formatBillingDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString(withLatn(locale)) : t("subscriptions.noDate"));
    const statusLabel = (d: DonationForProfile) => {
      if (d.status === "ACTIVE") return t("subscriptions.active");
      if (d.status === "PAUSED") return t("subscriptions.paused");
      if (d.status === "PAYMENT_FAILED") return tRecurring("subscriptionPaymentFailed");
      return t("subscriptions.cancelled");
    };
    return (
      <section>
        <h3 className="text-lg font-semibold text-gray-900 mb-3 flex items-center gap-2">
          <Calendar className="w-5 h-5 text-[#A5243D]" />
          {tRamadan("title")}
        </h3>
        <Card className="overflow-hidden p-6">
          {active ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xl font-bold text-gray-900">{formatDonationAmount(active.planAmount ?? active.totalAmount, active.currency)}</p>
                <Badge variant="outline" className={active.status === "ACTIVE" ? "border-green-300 bg-green-50 text-green-700" : active.status === "PAUSED" ? "border-amber-300 bg-amber-50 text-amber-700" : "border-gray-300 text-gray-600"}>
                  {statusLabel(active)}
                </Badge>
              </div>
              <p className="text-sm text-gray-600">{t("donations.nextBillingDate")}: <span className="text-gray-800">{formatBillingDate(active.nextBillingDate)}</span></p>
              {active.items?.length ? <p className="text-sm text-gray-600 line-clamp-2">{active.items.map((item) => item.campaign?.title).filter(Boolean).join(" · ")}</p> : null}
              <div className="flex flex-wrap gap-2 mt-2">
                <Button variant="default" size="sm" className="bg-[#A5243D] hover:bg-[#7D1830]" onClick={() => handleTabChange("subscriptions")}>
                  <Settings className="w-4 h-4 mr-1.5" />{t("subscriptions.manage")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 text-center py-4">
              <Calendar className="w-9 h-9 text-[#A5243D]" />
              <p className="text-gray-700 max-w-md">{tRamadan("introBody")}</p>
              {/* The scheduling page 404s for a non-admin donor while the service is off
                  (app/[locale]/ramadan-schedule/page.tsx), so this card never links there until
                  /api/ramadan/status confirms it's actually open (review, 2026-12-14). */}
              {ramadanEnabled ? (
                <Button asChild className="bg-[#A5243D] hover:bg-[#7D1830]">
                  <a href={miaPath("ramadanSchedule", locale)}>{tRamadan("title")}</a>
                </Button>
              ) : null}
            </div>
          )}
        </Card>
      </section>
    );
  };

  // Subscription settings dialog (kept as inline render)
  const renderSubscriptionDialog = () => {
    const sub = subscriptionSettingsDonation;
    if (!sub) return null;
    return (
      <Dialog
        open={!!sub}
        onOpenChange={(open) => !open && setSubscriptionSettingsDonation(null)}
      >
        <DialogContent className="z-[140] max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-md overflow-y-auto rounded-xl" overlayClassName="z-[130]" closeLabel={tCommon("close")} aria-describedby={`subscription-request-notice-${sub.subscriptionId}`} dir={isRtl ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle>{subscriptionRequestCopy(locale)[0]}</DialogTitle>
          </DialogHeader>
          <div className="space-y-6 pt-2">
            <div className="p-4 bg-[#A5243D]/5 border border-[#A5243D]/10 rounded-xl">
              <p className="text-lg font-semibold text-gray-900">
                {formatDonationAmount(sub.planAmount ?? sub.totalAmount, sub.currency)}{" "}
                {sub.frequency === "RAMADAN" ? tRamadan("title") : tCommon(sub.frequency === "DAILY" ? "freqDaily" : sub.frequency === "FRIDAY" ? "freqFriday" : "freqMonthly")}
              </p>
              {sub.items?.map((item) => (
                <p key={item.id} className="text-sm text-gray-600 mt-1">
                  • {item.campaign?.title}
                </p>
              ))}
            </div>
            {sub.subscriptionId && <SubscriptionRequests key={sub.subscriptionId} subscriptionId={sub.subscriptionId} />}
            {sub.subscriptionId && sub.status !== "CANCELLED" && sub.subscriptionProvider === "ALBARAKA" && <SubscriptionCardChange key={`card-${sub.subscriptionId}`} subscriptionId={sub.subscriptionId} locale={locale} />}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                className="gap-2 border-[#A5243D]/40 text-[#A5243D] hover:bg-[#A5243D]/10"
                onClick={() => handleDownload(sub.id)}
                disabled={isDownloading === sub.id || !donationReceiptAllowed(sub)}
              >
                {isDownloading === sub.id ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Receipt className="w-4 h-4" />
                )}
                {t("receipts.downloadPdfShort")}
              </Button>
            </div>

          </div>
        </DialogContent>
      </Dialog>
    );
  };

  const renderContent = (currentUser: UserProfile) => {
    switch (activeTab) {
      case "overview":
        return <React.Suspense fallback={<p role="status">{tSystem("loading")}</p>}><AccountOverview /></React.Suspense>;
      case "account":
        return renderAccount(currentUser);
      case "donations":
        return renderDonations(currentUser);
      case "subscriptions":
        return <><SubscriptionCardChangeResult />{renderSubscriptions(currentUser)}</>;
      case "ramadan":
        return renderRamadan(currentUser);
      case "cards":
        return <PaymentCards locale={locale} />;
      case "requests":
        return <DonationManagementRequests
          plans={profileSubscriptionRows(currentUser).map(plan => ({ id: plan.subscriptionId!, amount: plan.planAmount ?? plan.totalAmount, currency: plan.currency, frequency: plan.frequency, status: plan.status, title: plan.items?.map(item => item.campaign?.title).filter(Boolean).join(" · ") || "" }))}
          selectedId={focusedSubscriptionId}
          onSelect={subscriptionId => {
            setFocusedSubscriptionId(subscriptionId);
            const url = new URL(window.location.href);
            url.searchParams.set("tab", "requests");
            url.searchParams.set("subscriptionId", subscriptionId);
            window.history.replaceState(window.history.state, "", url);
          }}
        />;
      case "settings":
        return renderSettings(currentUser);
      case "support":
        return id ? <SupportForm userId={id} /> : null;
      default:
        return null;
    }
  };

  // ───────────────────────────── early states ──────────────────────────────

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <Loader2 className="w-12 h-12 animate-spin text-[#A5243D]" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <Card className="p-8 text-center max-w-md">
          <p className="text-red-600 text-lg font-semibold">{error}</p>
          <Button className="mt-4" onClick={() => window.location.reload()}>
            {t("misc.tryAgain")}
          </Button>
        </Card>
      </div>
    );
  }

  if (!user) return null;

  // ─────────────────────────────── sidebar ─────────────────────────────────
  const Sidebar = () => (
    <div className="flex flex-col h-full rounded-2xl border border-gray-200 shadow-sm bg-white">
      <div className="p-6 border-b border-gray-100">
        <div className="flex flex-col items-center text-center">
          {id && (
            <AvatarUploader
              userId={id}
              image={user.image}
              name={user.name}
              email={user.email}
              onUpdated={(nextImage) =>
                setUser((prev) => (prev ? { ...prev, image: nextImage } : prev))
              }
              size="md"
            />
          )}
          <h2 className="mt-4 text-lg font-semibold text-gray-900 truncate w-full">
            {user.name || t("account.namePlaceholder")}
          </h2>
          <p className="text-sm text-gray-500 truncate w-full mt-1">{user.email}</p>
        </div>
        <ImpactCompact
          activeSubscriptionsCount={user.activeSubscriptionsCount}
          totalDonationsCount={user.totalDonationsCount}
          totalDonatedAmountUSD={user.totalDonatedAmountUSD}
          streakMonths={user.streakMonths}
        />
      </div>

      <nav className="flex-1 p-4 space-y-1" dir={isRtl ? "rtl" : "ltr"}>
        {navigationItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? "page" : undefined}
              onClick={() => handleTabChange(item.id)}
              className={cn(
                "w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all",
                isActive
                  ? "bg-[#A5243D] text-white shadow-md shadow-[#A5243D]/20"
                  : "text-gray-700 hover:bg-gray-100"
              )}
            >
              <Icon className="w-5 h-5 shrink-0" />
              <div className="flex-1 text-start">
                <p className={cn(isActive ? "text-white" : "text-gray-900")}>{item.label}</p>
                {!isActive && (
                  <p className="text-xs text-gray-500 mt-0.5">{item.description}</p>
                )}
              </div>
              {isActive ? (
                <Check className="w-4 h-4" />
              ) : (
                <ChevronRight className={cn("w-4 h-4 text-gray-300", isRtl && "rotate-180")} />
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-gray-100">
        <button
          onClick={handleLogout}
          className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-red-600 hover:bg-red-50 transition-colors"
        >
          <LogOut className="w-5 h-5" />
          <span>{t("nav.logout")}</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      <Toaster position="top-center" />
      <div className="min-h-screen bg-gray-50">
        {/* Mobile tabs  label-first; icon only shows alongside on sm+ where there's room. */}
        <div className="lg:hidden sticky top-0 z-50 bg-gray-50 py-2 px-3 sm:px-6 shadow-sm">
          <Tabs dir={isRtl ? "rtl" : "ltr"} value={activeTab} onValueChange={handleTabChange}>
            <TabsList className="flex w-full flex-nowrap justify-start gap-1 overflow-x-auto h-auto p-1 bg-[#A5243D]/10 rounded-xl [scrollbar-width:none]">
              {navigationItems.map((item) => {
                const Icon = item.icon;
                return (
                  <TabsTrigger
                    key={item.id}
                    value={item.id}
                    className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap text-xs sm:text-sm font-medium px-3 py-2 data-[state=active]:bg-[#A5243D] data-[state=active]:text-white data-[state=active]:shadow-sm rounded-lg"
                  >
                    <Icon className="w-4 h-4 shrink-0 hidden sm:inline-block" />
                    <span className="whitespace-nowrap text-center leading-5">{item.label}</span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>
        </div>

        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          <div className="flex gap-8">
            <aside className="hidden lg:block w-80 shrink-0 sticky top-8 self-start">
              <Sidebar />
            </aside>

            <main className="flex-1 min-w-0">
              <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 sm:p-8">
                <div className="hidden lg:block mb-8 pb-6 border-b border-gray-100">
                  <div className="border-l-4 border-[#D8AA55] pl-4">
                    <h1 className="text-3xl font-bold text-gray-900">
                      {navigationItems.find((item) => item.id === activeTab)?.label}
                    </h1>
                    <p className="text-gray-600 mt-2">
                      {navigationItems.find((item) => item.id === activeTab)?.description}
                    </p>
                  </div>
                </div>

                <div className={isRtl ? "text-right" : ""}>{renderContent(user)}</div>
              </div>
            </main>
          </div>
        </div>
      </div>

      {/* Country picker */}
      <CountryPicker
        open={countryPickerOpen}
        onOpenChange={setCountryPickerOpen}
        currentCountryCode={user.countryCode}
        onSelect={handleCountrySelect}
      />

      {renderSubscriptionDialog()}
    </>
  );
};

export default ProfilePage;
