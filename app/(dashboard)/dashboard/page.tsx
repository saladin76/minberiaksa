"use client";

import { useLiveDonationRefresh } from "@/hooks/useLiveDonationRefresh";
import MultiPick from "@/components/dashboard/MultiPick";

import { DonationFinancialStatus } from "@/components/dashboard/DonationFinancialStatus";
import type { DonationFinancialSummary } from "@/lib/dashboard/donation-financial-summary";

import { DashboardFilterPanel } from "@/components/dashboard/DashboardFilterPanel";
import { normalizeDashboardCampaignFilterOptions, dashboardCampaignBelongsToCategory } from "@/lib/dashboard/home-campaign-filter";
import { useEffect, useState, useRef, useCallback, useMemo } from "react";
import { useLocale } from "next-intl";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  BarChart3,
  PieChart as PieChartIcon,
  Search,
  ChevronDown,
  Loader2,
  LayoutDashboard,
  RefreshCw,
  Eye,
  Wallet,
  Repeat,
  HandCoins,
  Landmark,
  Users,
  Calculator,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { CHART_THEME } from "@/lib/dashboard/chart-theme";
import { HomeDonationSummary } from "@/components/dashboard/HomeDonationSummary";
import { MetricSummaryBand } from "@/components/dashboard/MetricSummaryBand";
import { summarizeScopedDonationChart } from "@/lib/dashboard/donation-chart-filter-scope";
import {
  DashboardFilterBar,
  type ActiveFilterChip,
} from "@/components/dashboard/DashboardFilterBar";
import { useCurrency } from "@/context/CurrencyContext";
import {
  ResponsiveContainer,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ComposedChart,
  BarChart,
  Bar,
  Line,
  Area,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import axios from "axios";
import { toast } from "react-hot-toast";
import { cn } from "@/lib/utils";
import {
  createFormatDashboardMoney,
  donationDisplayTotalLocal,
  DASHBOARD_DISPLAY_SYMBOLS,
} from "@/lib/dashboard/format-dashboard-money";
import { getPeriodDateKeys } from "@/lib/dashboard/period-date-range";
import { dashboardDonationScopeParams, dashboardStatsScopeParams } from "@/lib/dashboard/home-donation-scope";
import { dashboardDonationDisplayDate } from "@/lib/dashboard/donation-ledger-date";
import { homeFiltersAreModified } from "@/lib/dashboard/home-filter-defaults";
import {
  istanbulTodayKey,
  istanbulAddCalendarDaysKey,
  formatIstanbulDateKeyLabel,
} from "@/lib/dashboard/istanbul-client-date";
import { DonationTableCountryColumn } from "@/components/dashboard/DonationTableCountryColumn";
import { DonationSourceBadge } from "@/components/dashboard/DonationSourceBadge";
import { DonationsFilterActions } from "@/components/dashboard/DonationsFilterActions";
import { DonorSearchInput } from "@/components/dashboard/DonorSearchInput";
import { getCountryDisplayNameFromCode } from "@/lib/dashboard/country-display-name";
import {
  DashboardPieLegendByCount,
  DashboardPieLegendByValue,
} from "@/components/dashboard/DashboardPieLegend";
import { useViewUserProfile } from "@/context/ViewUserProfileContext";
import DonationDetailsDialog, { type DonationDetailsTarget } from "@/components/dashboard/DonationDetailsDialog";
import { DonationGatewayBadge } from "@/components/dashboard/DonationGatewayBadge";
import { DONATION_PROVIDER_OPTIONS } from "@/lib/dashboard/donation-provider-filter";
import { ExportReportDialog, EXPORT_DEFAULTS, type ExportFormState } from "@/components/dashboard/ExportReportDialog";
import { useDonationActions } from "@/components/dashboard/donations/useDonationActions";
import { userCanEditDonations, userCanExportReports } from "@/lib/dashboard/permissions";
import { useSession } from "next-auth/react";
import { dashDir, dashIntl, dt, dtx } from "@/lib/dashboard/i18n";
import { donationCadenceLabel } from "@/lib/dashboard/donation-cadence-label";

interface ChartDataPoint {
  date: string;
  amountUSD: number;
  count: number;
  amountOneTime: number;
  countOneTime: number;
  amountMonthly: number;
  countMonthly: number;
  amountFailed: number;
  countFailed: number;
  countPending?: number;
  teamSupport: number;
  fees: number;
}

interface Category {
  id: string;
  name: string;
}

interface CampaignOption {
  id: string;
  title: string;
  // Normalized by normalizeDashboardCampaignFilterOptions.
  categoryId?: string;
  categoryIds: string[];
}

interface UserOption {
  id: string;
  name: string | null;
  email: string;
}

import { DonorAccountBadge } from "@/components/dashboard/DonorAccountBadge";

interface DonationRow {
  id: string;
  locale?: string | null;
  securityMode?: "2D" | "3D" | null;
  totalAmount: number;
  amount: number;
  amountUSD?: number | null;
  currency: string;
  teamSupport: number;
  fees: number;
  type: string;
  frequency?: string | null;
  /** A charge of a Ramadan schedule: shown as that, not as a monthly renewal. */
  ramadan?: boolean | null;
  /** true when this row is an automatic renewal rather than the signup charge */
  isRecurringCharge?: boolean;
  /** Failed attempts by the same donor that this settled donation superseded (hidden from this list). */
  recoveredAttempts?: number;
  /** 1-based position within its subscription (1 = signup charge) */
  subscriptionCycle?: number | null;
  renewalNumber?: number | null;
  testCycle?: number | null;
  financialSummary?: DonationFinancialSummary | null;
  status: string;
  paidAt?: string | null;
  provider?: string | null;
  providerOrderId?: string | null;
  providerErrorMessage?: string | null;
  paymentMethod?: string | null;
  attribution?: Record<string, unknown> | null;
  conversionEventsSentAt?: string | null;
  conversionFailedEventsSentAt?: string | null;
  createdAt: string;
  donor: { id: string; name: string | null; email: string; accountStatus?: import("@/lib/dashboard/donor-account").DonorAccountStatus };
  donorCountryCode?: string | null;
  campaigns: { id: string; title: string }[];
  categories: { id: string; name: string }[];
  /** Waqf lines (metres or shares): a waqf purchase carries no project or category. */
  waqf?: { unit: string; count: number; amount: number }[];
  referral: { id: string; code: string; name?: string | null } | null;
}

interface DashboardStats {
  totalCampaigns: number;
  totalCategories: number;
  totalDonations: number;
  totalUsers: number;
  totalAmount: number;
  allTimeRevenue?: number;
  /** Sum of all PAID donations (USD)  ignores period / category / campaign filters */
  paidRevenueAllTimeUnfiltered?: number;
  /** All-time companions to the above  safe to show beside a figure labelled "كل الوقت". */
  paidCountAllTimeUnfiltered?: number;
  activeMonthlyCountUnfiltered?: number;
  monthlyRecurringRevenueUnfiltered?: number;
  paidCount?: number;
  failedCount?: number;
  failedTotalAmount?: number;
  oneTimeCount: number;
  monthlyCount: number;
  oneTimeAllCount?: number;
  monthlyAllCount?: number;
  activeMonthlyCount: number;
  monthlyStoppedCount?: number;
  activeMonthlyAmountUSD?: number;
  monthlyStoppedAmountUSD?: number;
  monthlyRecurringRevenue: number;
  thisMonthRevenue: number;
  oneTimeTotalAmount?: number;
  monthlyTotalAmount?: number;
  campaignDonationsTotal: number;
  categoryDonationsTotal: number;
  campaignDonationsCount?: number;
  categoryDonationsCount?: number;
  teamSupportTotal?: number;
  feesTotal?: number;
  recentDonations: Array<{
    id: string;
    amount: number;
    currency: string;
    donorName: string;
    type: string;
    status?: string;
    provider?: string | null;
    campaignTitle: string | null;
    categoryName: string | null;
    createdAt: string;
  }>;
}

type ChartViewType = "bar" | "line" | "area";
type ChartPeriod = "day" | "yesterday" | "week" | "month" | "year" | "all" | "custom";
type ChartMetric = "amount" | "teamSupport" | "fees";

const PERIOD_LABELS: Record<ChartPeriod, string> = {
  get day() { return dt("اليوم"); },
  get yesterday() { return dt("أمس"); },
  get week() { return dt("أسبوع"); },
  get month() { return dt("شهر"); },
  get year() { return dt("سنة"); },
  get all() { return dt("كل الوقت"); },
  get custom() { return dt("مخصص"); },
};

// Was a local block of raw hex duplicated verbatim in monthly/page.tsx and built on a generic
// blue rather than the brand colour. Aliased so every existing CHART_COLORS.* reference in
// this file keeps working while the values now come from one shared, brand-anchored palette.
const CHART_COLORS = {
  primary: CHART_THEME.primary,
  primaryLight: CHART_THEME.primaryLight,
  secondary: CHART_THEME.primaryDark,
  grid: CHART_THEME.grid,
  text: CHART_THEME.text,
};

const PAGE_SIZE = 10;

/** Returns { start, end } in YYYY-MM-DD for the donations API; null = no filter (all time) */
function getDonationsDateRange(
  period: ChartPeriod,
  dateFrom: string,
  dateTo: string
): { start: string | null; end: string | null } {
  // Calendar-aware semantics live in the shared helper  keep the in-file
  // adapter so existing callers don't have to thread the period type.
  return getPeriodDateKeys(period, dateFrom, dateTo);
}

const pickList = (v: string) => (v && v !== "all" ? v.split(",").filter(Boolean) : []);
const pickValue = (xs: string[]) => (xs.length ? xs.join(",") : "all");
export default function DashboardPage() {
  const locale = useLocale() as string;
  const searchParams = useSearchParams();
  const { convertToCurrency, getSelectedCurrency } = useCurrency();

  /** Stats API + chart series are USD; scale for selected display currency */
  const convertUsdToDisplay = useCallback(
    (usd: number) => {
      const code = getSelectedCurrency?.() ?? "DEFAULT";
      if (code === "DEFAULT") return usd;
      const r = convertToCurrency(usd);
      return typeof r?.convertedValue === "number" ? r.convertedValue : usd;
    },
    [getSelectedCurrency, convertToCurrency]
  );

  /** Format values already in display currency (used for chart series after `convertUsdToDisplay`) */
  const formatInSelectedCurrency = useCallback(
    (n: number, approximate?: boolean) => {
      const selected = getSelectedCurrency?.() ?? "DEFAULT";
      const decimals = approximate
        ? { minimumFractionDigits: 0, maximumFractionDigits: 0 }
        : { minimumFractionDigits: 2, maximumFractionDigits: 2 }; // "$2,834,383.30", never ".3"
      const val = typeof n === "number" ? (approximate ? Math.round(n) : n) : 0;
      if (selected === "DEFAULT") {
        const sym = DASHBOARD_DISPLAY_SYMBOLS.USD ?? "$";
        return sym + val.toLocaleString(undefined, decimals);
      }
      const sym = DASHBOARD_DISPLAY_SYMBOLS[selected] ?? `${selected} `;
      return sym + val.toLocaleString(undefined, decimals);
    },
    [getSelectedCurrency]
  );

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);
  const statsRequestRef = useRef<AbortController | null>(null);
  const statsTimeoutRef = useRef<number | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignOption[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [usersSearchInput, setUsersSearchInput] = useState("");
  const [usersSearchCommitted, setUsersSearchCommitted] = useState("");
  const [usersSearchLoading, setUsersSearchLoading] = useState(false);

  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [selectedCampaign, setSelectedCampaign] = useState<string>("all");
  const [selectedUserId, setSelectedUserId] = useState<string>("all");

  // A deep-linked donor is the initial selection, not a permanent lock.
  // Depend on the actual URL value, not the entire searchParams object, so
  // clearing the donor is not undone by unrelated query-string changes.
  const linkedDonorId = searchParams.get("userId");
  useEffect(() => {
    const uid = linkedDonorId;
    if (uid && uid !== "all") {
      setSelectedUserId(uid);
      fetch(`/api/users/${uid}`)
        .then((r) => r.json())
        .then((data) => {
          const u = data?.user;
          if (u)
            setUsers((prev) => {
              if (prev.some((x) => x.id === u.id)) return prev;
              return [{ id: u.id, name: u.name ?? null, email: u.email ?? "" }, ...prev];
            });
        })
        .catch(() => {});
    }
  }, [linkedDonorId]);

  const [chartData, setChartData] = useState<ChartDataPoint[]>([]);

  const displayChartData = useMemo(
    () =>
      chartData.map((d) => ({
        ...d,
        amountUSD: convertUsdToDisplay(d.amountUSD),
        amountOneTime: convertUsdToDisplay(d.amountOneTime),
        amountMonthly: convertUsdToDisplay(d.amountMonthly),
        amountFailed: convertUsdToDisplay(d.amountFailed),
        teamSupport: convertUsdToDisplay(d.teamSupport),
        fees: convertUsdToDisplay(d.fees),
      })),
    [chartData, convertUsdToDisplay]
  );

  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState(false);
  const chartRequestId = useRef(0);
  /** True while a filter-change load is in flight; a quiet refresh must not supersede it. */
  const chartLoadingRef = useRef(false);
  const todayLoadingRef = useRef(false);
  // "Today" card: same filters as the indicators, but the period is always the
  // current Istanbul day and only settled (PAID) donations count as revenue.
  const [todayData, setTodayData] = useState<ChartDataPoint[]>([]);
  const [todayLoading, setTodayLoading] = useState(true);
  const [todayError, setTodayError] = useState(false);
  const [newRecurring, setNewRecurring] = useState<{ count: number | null; amountUSD: number | null; loading: boolean; error: boolean }>({ count: null, amountUSD: null, loading: true, error: false });
  const fetchNewRecurring = useCallback(async () => {
    try {
      const response = await axios.get<{ count?: number; amountUSD?: number }>("/api/admin/dashboard-new-recurring");
      if (typeof response.data?.count !== "number") throw new Error("Invalid response");
      setNewRecurring({ count: response.data.count, amountUSD: typeof response.data.amountUSD === "number" ? response.data.amountUSD : null, loading: false, error: false });
    } catch { setNewRecurring({ count: null, amountUSD: null, loading: false, error: true }); }
  }, []);
  useEffect(() => { void fetchNewRecurring(); }, [fetchNewRecurring]);
  const todayRequestId = useRef(0);
  const [chartView, setChartView] = useState<ChartViewType>("bar");
  const [chartPeriod, setChartPeriod] = useState<ChartPeriod>("month");
  useEffect(() => {
    const id = searchParams.get("donationId");
    if (id && /^[a-f0-9]{24}$/i.test(id)) { setDonationsSearch(id); setChartPeriod("all"); }
  }, [searchParams]);
  const [chartMetric, setChartMetric] = useState<ChartMetric>("amount");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [donationsSortBy, setDonationsSortBy] = useState<"date" | "amount">("date");
  const [donationsSortOrder, setDonationsSortOrder] = useState<"asc" | "desc">("desc");
  const [showFailed, setShowFailed] = useState(false);
  const [donationsStatusFilter, setDonationsStatusFilter] = useState<"all" | "RESOLVED" | "PAID" | "PENDING" | "FAILED">("RESOLVED");
  /** Applied donor search (name or email) for the أحدث التبرعات table  server-side, not a page filter. */
  const [donationsSearch, setDonationsSearch] = useState("");
  const [donationsTypeFilter, setDonationsTypeFilter] = useState<"all" | "ONE_TIME" | "MONTHLY">("all");
  const [donationLocaleFilter, setDonationLocaleFilter] = useState<string>("all");
  const [donationCountryFilter, setDonationCountryFilter] = useState<string>("all");
  const [donationProviderFilter, setDonationProviderFilter] = useState("all");
  const [donationSourceFilter, setDonationSourceFilter] = useState("all");

  // Saved filter sets and "campaign for this result" (owner, 2026-11-21).
  type SavedView = { id: string; name: string; filters: Record<string, string>; shared: boolean; mine: boolean; ownerName: string | null };
  const [savedViews, setSavedViews] = useState<SavedView[]>([]), [activeViewId, setActiveViewId] = useState("");
  const loadViews = useCallback(() => {
    fetch("/api/admin/dashboard-views", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.views) setSavedViews(d.views as SavedView[]); }).catch(() => {});
  }, []);
  useEffect(() => { loadViews(); }, [loadViews]);
  const currentFilters = (): Record<string, string> => ({ selectedCategory, selectedCampaign, donationSourceFilter, donationLocaleFilter, donationCountryFilter, donationProviderFilter, donationsStatusFilter, donationsTypeFilter, chartPeriod, dateFrom, dateTo });
  const applyView = (v: SavedView) => {
    const f = v.filters;
    if (f.selectedCategory) setSelectedCategory(f.selectedCategory);
    if (f.selectedCampaign) setSelectedCampaign(f.selectedCampaign);
    if (f.donationSourceFilter) setDonationSourceFilter(f.donationSourceFilter);
    if (f.donationLocaleFilter) setDonationLocaleFilter(f.donationLocaleFilter);
    if (f.donationCountryFilter) setDonationCountryFilter(f.donationCountryFilter);
    if (f.donationProviderFilter) setDonationProviderFilter(f.donationProviderFilter);
    if (f.donationsStatusFilter) setDonationsStatusFilter(f.donationsStatusFilter as typeof donationsStatusFilter);
    if (f.donationsTypeFilter) setDonationsTypeFilter(f.donationsTypeFilter as typeof donationsTypeFilter);
    if (f.chartPeriod) setChartPeriod(f.chartPeriod as ChartPeriod);
    setDateFrom(f.dateFrom ?? ""); setDateTo(f.dateTo ?? "");
  };
  const saveView = async () => {
    const name = window.prompt(dt("اسم العرض (مثلاً: متبرعو تركيا عبر فيسبوك)"));
    if (!name?.trim()) return;
    const shared = window.confirm(dt("مشاركة هذا العرض مع الفريق؟ (موافق = مشترك، إلغاء = لي فقط)"));
    await fetch("/api/admin/dashboard-views", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim(), filters: currentFilters(), shared }) }).catch(() => undefined);
    loadViews();
  };
  const deleteView = async () => {
    const v = savedViews.find((x) => x.id === activeViewId);
    if (!v || !v.mine || !window.confirm(dt("حذف العرض «{0}»؟", [v.name]))) return;
    await fetch(`/api/admin/dashboard-views?id=${v.id}`, { method: "DELETE" }).catch(() => undefined);
    setActiveViewId(""); loadViews();
  };
  /** Opens a new campaign whose smart audience carries the filters that exist on both sides; the rest is listed. */
  const campaignForResult = () => {
    const list = (v: string) => (v && v !== "all" ? v.split(",").filter((x) => x && x !== "__unset") : []);
    const kept: string[] = [], dropped: string[] = [];
    const filters: Record<string, unknown> = {};
    const countries = list(donationCountryFilter).map((c) => c.toUpperCase()); if (countries.length) { filters.countries = countries; kept.push(dt("الدولة")); }
    const locales = list(donationLocaleFilter); if (locales.length) { filters.locales = locales; kept.push(dt("اللغة")); }
    const sources = list(donationSourceFilter).filter((x) => x !== "unknown"); if (sources.length) { filters.sourceChannels = sources; kept.push(dt("مصدر التبرع")); }
    let projects = list(selectedCampaign);
    if (!projects.length && list(selectedCategory).length) { projects = campaigns.filter((c) => list(selectedCategory).some((cid) => dashboardCampaignBelongsToCategory(c, cid))).map((c) => c.id); if (projects.length) kept.push(dt("الفئة (بمشاريعها)")); }
    else if (projects.length) kept.push(dt("المشروع"));
    if (projects.length) filters.projectIds = projects;
    const days: Partial<Record<ChartPeriod, number>> = { day: 1, yesterday: 2, week: 7, month: 31, year: 366 };
    const span = chartPeriod === "custom" && dateFrom ? Math.max(1, Math.ceil((Date.now() - new Date(dateFrom).getTime()) / 864e5)) : days[chartPeriod];
    if (span) { filters.donatedWithinDays = span; kept.push(dt("تبرّع خلال آخر {0} يوماً", [span])); }
    if (donationProviderFilter !== "all") dropped.push(dt("بوابة الدفع"));
    if (donationsTypeFilter !== "all") dropped.push(dt("نوع التبرع"));
    if (donationsStatusFilter !== "RESOLVED") dropped.push(dt("حالة التبرع"));
    const payload = btoa(unescape(encodeURIComponent(JSON.stringify({ filters, kept, dropped }))));
    window.location.assign(`/dashboard/communication/campaigns/new?audience=${encodeURIComponent(payload)}`);
  };
  const [countryOptions, setCountryOptions] = useState<{ code: string; count: number }[]>([]);
  const [countryUnsetCount, setCountryUnsetCount] = useState(0);

  const [donations, setDonations] = useState<DonationRow[]>([]);
  const [donationsPage, setDonationsPage] = useState(1);
  const [donationsTotal, setDonationsTotal] = useState(0);
  const [donationsLoading, setDonationsLoading] = useState(false);
  const [donationsFetchedOnce, setDonationsFetchedOnce] = useState(false);
  const donationsRequestId = useRef(0);
  const liveListSignature = useRef<string | null>(null);
  const [donationDetails, setDonationDetails] = useState<{
    open: boolean;
    mode: "attribution" | "payment" | "error" | "overview";
    donation: DonationDetailsTarget | null;
  }>({ open: false, mode: "attribution", donation: null });
  const openDonationDetails = (mode: "attribution" | "payment" | "error" | "overview", d: DonationRow) => {
    setDonationDetails({
      open: true,
      mode,
      donation: {
        id: d.id,
        donor: d.donor, totalAmount: d.totalAmount, teamSupport: d.teamSupport, currency: d.currency, locale: d.locale, donorCountryCode: d.donorCountryCode, securityMode: d.securityMode, campaigns: d.campaigns, categories: d.categories,
        provider: d.provider ?? null,
        providerOrderId: d.providerOrderId ?? null,
        providerErrorMessage: d.providerErrorMessage ?? null,
        paymentMethod: d.paymentMethod ?? null,
        attribution: d.attribution ?? null,
        conversionEventsSentAt: d.conversionEventsSentAt ?? null,
        conversionFailedEventsSentAt: d.conversionFailedEventsSentAt ?? null,
        status: d.status ?? null,
        // For the "will it appear in the ad account" note: Meta credits a click only within 7 days of payment.
        paidAt: d.paidAt ?? null,
        createdAt: d.createdAt ?? null,
      },
    });
  };

  // Fetch categories and campaigns
  useEffect(() => {
    const fetchFilters = async () => {
      try {
        const lc = locale || "ar";
        const [categoriesRes, campaignsRes] = await Promise.all([
          fetch(`/api/categories?locale=${lc}&counts=true&limit=200`),
          fetch(`/api/admin/dashboard-filter-options?locale=${encodeURIComponent(lc)}`),
        ]);
        if (!categoriesRes.ok || !campaignsRes.ok) {
          throw new Error("Dashboard filter options request failed");
        }
        const categoriesJson = await categoriesRes.json();
        const campaignsJson = await campaignsRes.json();
        setCategories(Array.isArray(categoriesJson?.items) ? categoriesJson.items : []);
        setCampaigns(normalizeDashboardCampaignFilterOptions(campaignsJson?.items));
      } catch (error) {
        console.error("Error fetching filters:", error);
      }
    };
    fetchFilters();
  }, [locale]);

  // Fetch distinct donor countries for the country filter dropdown
  const fetchCountries = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/donations/countries");
      if (!res.ok) return;
      const data = await res.json();
      setCountryOptions(Array.isArray(data?.countries) ? data.countries : []);
      setCountryUnsetCount(Number(data?.unsetCount) || 0);
    } catch (error) {
      console.error("Error fetching donor countries:", error);
    }
  }, []);

  useEffect(() => {
    fetchCountries();
  }, [fetchCountries]);

  const commitUsersSearch = useCallback(() => {
    setUsersSearchCommitted(usersSearchInput.trim());
  }, [usersSearchInput]);

  // Donor search runs only after Enter / search click (usersSearchCommitted)
  useEffect(() => {
    if (!usersSearchCommitted) return;
    const controller = new AbortController();
    setUsersSearchLoading(true);
    const run = async () => {
      try {
        const res = await fetch(
          `/api/users?search=${encodeURIComponent(usersSearchCommitted)}`,
          { signal: controller.signal }
        );
        const data = await res.json();
        if (!res.ok) {
          toast.error(typeof data?.error === "string" ? data.error : dt("فشل البحث عن المستخدمين"));
          setUsers([]);
          return;
        }
        setUsers(data.users ?? []);
      } catch (e) {
        if ((e as { name?: string }).name !== "AbortError") setUsers([]);
      } finally {
        setUsersSearchLoading(false);
      }
    };
    run();
    return () => controller.abort();
  }, [usersSearchCommitted]);

  // When not in "search results" mode, keep list small so selected donor still shows a label
  useEffect(() => {
    if (usersSearchCommitted) return;
    if (selectedUserId === "all") {
      setUsers([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/users/${selectedUserId}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const u = data?.user;
        if (u)
          setUsers([{ id: u.id, name: u.name ?? null, email: u.email ?? "" }]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [usersSearchCommitted, selectedUserId]);

  // Chart data (filters + period + from/to + user  user from state or URL when coming via link)
  const fetchChartData = useCallback(async (quiet = false) => {
    // URL deep-link is synchronized into selectedUserId above. Never silently
    // re-apply the URL donor after the user explicitly clears that selection.
    const effectiveUserId = selectedUserId;
    if (quiet && chartLoadingRef.current) return;
    const requestId = ++chartRequestId.current;
    // A quiet refresh keeps the same filter, so the figures on screen stay until the new ones arrive.
    if (!quiet) {
      chartLoadingRef.current = true;
      setChartLoading(true);
      setChartError(false);
      setChartData([]); // Never show stale amounts under the newly selected filter.
    }
    try {
      const { start, end } = getDonationsDateRange(chartPeriod, dateFrom, dateTo);
      const params = dashboardDonationScopeParams({
        categoryId: selectedCategory, campaignId: selectedCampaign,
        userId: effectiveUserId, start, end,
        locale: donationLocaleFilter, country: donationCountryFilter,
        provider: donationProviderFilter, source: donationSourceFilter, status: donationsStatusFilter,
        donationType: donationsTypeFilter,
      });
      params.set("period", chartPeriod);
      if (effectiveUserId === "all") params.set("hideRecoveredFailures", "all");
      const response = await axios.get(`/api/admin/donations/chart?${params}`);
      if (requestId !== chartRequestId.current) return;
      if (!Array.isArray(response.data)) throw new Error("Invalid chart response");
      setChartData(response.data);
    } catch (error) {
      if (requestId !== chartRequestId.current) return;
      console.error("Error fetching chart data:", error);
      if (quiet) return;
      setChartError(true);
      setChartData([]);
    } finally {
      if (requestId === chartRequestId.current) { chartLoadingRef.current = false; setChartLoading(false); }
    }
  }, [selectedCategory, selectedCampaign, selectedUserId, chartPeriod, dateFrom, dateTo, donationLocaleFilter, donationCountryFilter, donationProviderFilter, donationSourceFilter, donationsStatusFilter, donationsTypeFilter]);

  useEffect(() => {
    fetchChartData();
  }, [fetchChartData]);

  const fetchTodayData = useCallback(async (quiet = false) => {
    if (quiet && todayLoadingRef.current) return;
    const requestId = ++todayRequestId.current;
    if (!quiet) {
      todayLoadingRef.current = true;
      setTodayLoading(true);
      setTodayError(false);
      setTodayData([]);
    }
    try {
      const { start, end } = getDonationsDateRange("day", "", "");
      const params = dashboardDonationScopeParams({
        categoryId: selectedCategory, campaignId: selectedCampaign,
        userId: selectedUserId, start, end,
        locale: donationLocaleFilter, country: donationCountryFilter,
        provider: donationProviderFilter, source: donationSourceFilter, status: "PAID",
        donationType: donationsTypeFilter,
      });
      params.set("period", "day");
      const response = await axios.get(`/api/admin/donations/chart?${params}`);
      if (requestId !== todayRequestId.current) return;
      if (!Array.isArray(response.data)) throw new Error("Invalid chart response");
      setTodayData(response.data);
    } catch (error) {
      if (requestId !== todayRequestId.current) return;
      console.error("Error fetching today's donations:", error);
      if (quiet) return;
      setTodayError(true);
      setTodayData([]);
    } finally {
      if (requestId === todayRequestId.current) { todayLoadingRef.current = false; setTodayLoading(false); }
    }
  }, [selectedCategory, selectedCampaign, selectedUserId, donationLocaleFilter, donationCountryFilter, donationProviderFilter, donationSourceFilter, donationsTypeFilter]);

  useEffect(() => {
    fetchTodayData();
  }, [fetchTodayData]);

  // Stats  affected by فترة (period + dateFrom/dateTo) and category/campaign filters
  const fetchStats = useCallback(async () => {
    statsRequestRef.current?.abort();
    if (statsTimeoutRef.current !== null) window.clearTimeout(statsTimeoutRef.current);
    const controller = new AbortController();
    statsRequestRef.current = controller;
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 20_000);
    statsTimeoutRef.current = timeout;
    try {
      const { start, end } = getDonationsDateRange(chartPeriod, dateFrom, dateTo);
      const params = dashboardStatsScopeParams({
        categoryId: selectedCategory, campaignId: selectedCampaign,
        start, end,
        locale: donationLocaleFilter, country: donationCountryFilter,
        provider: donationProviderFilter,
      }, chartPeriod);
      const response = await fetch(`/api/admin/stats?${params}`, { signal: controller.signal });
      const data = await response.json();
      if (statsRequestRef.current !== controller) return;
      if (!response.ok) {
        const message = data?.details || data?.error || dt("فشل في تحميل إحصائيات لوحة التحكم");
        setStatsError(message);
        toast.error(message);
        return;
      }
      setStats(data);
      setStatsError(null);
    } catch (error) {
      if (statsRequestRef.current !== controller) return;
      console.error("Error fetching stats:", error);
      const message = timedOut
        ? dt("استغرق تحميل الإحصائيات أكثر من 20 ثانية. يمكنك إعادة المحاولة.")
        : dt("فشل في تحميل إحصائيات لوحة التحكم");
      setStatsError(message);
      toast.error(message);
    } finally {
      window.clearTimeout(timeout);
      if (statsTimeoutRef.current === timeout) statsTimeoutRef.current = null;
      if (statsRequestRef.current === controller) {
        statsRequestRef.current = null;
        setLoading(false);
      }
    }
  }, [chartPeriod, dateFrom, dateTo, selectedCategory, selectedCampaign, donationLocaleFilter, donationCountryFilter, donationProviderFilter]);

  useEffect(() => {
    fetchStats();
    return () => {
      statsRequestRef.current?.abort();
      statsRequestRef.current = null;
      if (statsTimeoutRef.current !== null) {
        window.clearTimeout(statsTimeoutRef.current);
        statsTimeoutRef.current = null;
      }
    };
  }, [fetchStats]);

  // Donations list  uses تصفية النتائج + chart time span (period + from/to) + sort
  const fetchDonations = useCallback(
    async (page: number, append: boolean, quiet = false) => {
      const requestId = ++donationsRequestId.current;
      if (!append && !quiet) {
        // Do not leave rows from the previous filter visible while the new
        // query is loading, or after it fails.
        setDonations([]);
        setDonationsTotal(0);
      }
      if (!quiet) setDonationsLoading(true);
      try {
        const { start, end } = getDonationsDateRange(chartPeriod, dateFrom, dateTo);
        const params = dashboardDonationScopeParams({
          categoryId: selectedCategory, campaignId: selectedCampaign,
          userId: selectedUserId, start, end,
          locale: donationLocaleFilter, country: donationCountryFilter,
          provider: donationProviderFilter, source: donationSourceFilter, status: donationsStatusFilter,
          donationType: donationsTypeFilter,
        });
        params.set("page", String(page));
        params.set("limit", String(PAGE_SIZE));
        params.set("sortBy", donationsSortBy);
        params.set("sortOrder", donationsSortOrder);
        // A failed attempt whose donor completed a donation within 24 hours is left out of the list and of the
        // failure indicator alike, in the failed view too. One donor's own view keeps every attempt.
        if (selectedUserId === "all") params.set("hideRecoveredFailures", "all");
        // Chart and table must use the same financial period: settled paid
        // donations use paidAt; unresolved attempts use createdAt.
        if (start && end) params.set("dateBasis", "accounting");
        if (donationsSearch) params.set("search", donationsSearch);
        const res = await fetch(`/api/donations?${params}`);
        const data = await res.json();
        if (requestId !== donationsRequestId.current) return;
        if (!res.ok) {
          if (!quiet) toast.error(data?.error || dt("فشل في تحميل التبرعات"));
          return;
        }
        const list = Array.isArray(data.donations) ? data.donations : [];
        setDonations((prev) => (append ? [...prev, ...list] : list));
        setDonationsTotal(data.pagination?.total ?? 0);
        if (!append) {
          // The live refresh reloads this list only. When it finds a new or changed first page, the
          // indicators above it are stale too, so they are reloaded in place (no flicker, same filter).
          const signature = `${data.pagination?.total ?? 0}|${list.map((row: DonationRow) => `${row.id}:${row.status}`).join(",")}`;
          if (quiet && liveListSignature.current !== null && liveListSignature.current !== signature) {
            void fetchChartData(true);
            void fetchTodayData(true);
          }
          liveListSignature.current = signature;
        }
      } catch (error) {
        if (requestId !== donationsRequestId.current) return;
        console.error("Error fetching donations:", error);
        if (!quiet) toast.error(dt("فشل في تحميل التبرعات"));
      } finally {
        if (requestId === donationsRequestId.current) {
          setDonationsLoading(false);
          setDonationsFetchedOnce(true);
        }
      }
    },
    [
      selectedCategory,
      selectedCampaign,
      selectedUserId,
      chartPeriod,
      dateFrom,
      dateTo,
      donationsSortBy,
      donationsSortOrder,
      donationsStatusFilter,
      donationsTypeFilter,
      donationLocaleFilter,
      donationCountryFilter,
      donationProviderFilter,
      donationSourceFilter,
      donationsSearch,
      fetchChartData,
      fetchTodayData,
    ]
  );

  useLiveDonationRefresh(() => fetchDonations(1, false, true), donationsPage === 1);

  // Fetch donations when filters or time span or sort change. fetchDonations is rebuilt exactly when one of
  // them changes, so it is the only dependency. It does not wait for the statistics request any more: that
  // one feeds the all-time band and the split charts, and used to hold this list back by its full duration.
  useEffect(() => {
    setDonationsPage(1);
    void fetchDonations(1, false);
  }, [fetchDonations]);

  const loadMoreDonations = () => {
    const next = donationsPage + 1;
    setDonationsPage(next);
    fetchDonations(next, true);
  };

  const hasMoreDonations =
    donations.length < donationsTotal && !donationsLoading;

  const formatMoney = useMemo(
    () =>
      createFormatDashboardMoney({
        getSelectedCurrency,
        convertToCurrency,
      }),
    [getSelectedCurrency, convertToCurrency]
  );

  const { openUserProfile } = useViewUserProfile();

  // Right-click edit/delete on donation rows. Gated on the new `donationsEdit`
  // permission so STAFF only gets it when explicitly granted. ADMIN always.
  const { data: sessionForActions } = useSession();
  const canEditDonations = userCanEditDonations(sessionForActions?.user);
  const canExportReports = userCanExportReports(sessionForActions?.user);
  const refreshAfterDonationMutation = useCallback(() => {
    setDonationsPage(1);
    void Promise.all([
      fetchDonations(1, false),
      fetchStats(),
      fetchChartData(),
      fetchTodayData(),
      fetchCountries(),
      fetchNewRecurring(),
    ]);
  }, [fetchDonations, fetchStats, fetchChartData, fetchTodayData, fetchCountries, fetchNewRecurring]);
  const donationActions = useDonationActions({
    enabled: canEditDonations,
    onChange: refreshAfterDonationMutation,
  });

  // ── Export dialog state (popup with full filter setup before download) ─────
  const [exportOpen, setExportOpen] = useState(false);
  const exportDefaults: ExportFormState = useMemo(() => {
    const { start, end } = getDonationsDateRange(chartPeriod, dateFrom, dateTo);
    // Send "custom" with the Istanbul range we already computed for every
    // preset other than "all". The export dialog's built-in day/week/month
    // computation runs in the browser's local timezone and assumes "last N
    // days", which now disagrees with the calendar-day semantics on screen
    // (اليوم = today only, شهر = from the 1st, etc.).
    return {
      ...EXPORT_DEFAULTS,
      period: chartPeriod === "all" ? "all" : "custom",
      start: start ?? "",
      end: end ?? "",
      categoryId: selectedCategory,
      campaignId: selectedCampaign,
      status: donationsStatusFilter,
      type: donationsTypeFilter,
      locale: donationLocaleFilter === "all" ? "all" : String(donationLocaleFilter),
      country: donationCountryFilter,
      provider: donationProviderFilter,
      source: donationSourceFilter,
      userId: selectedUserId,
      // Same financial calendar and the same hidden recovered attempts as the list on screen.
      dateBasis: "accounting" as const,
      hideRecoveredFailures: selectedUserId === "all" ? ("all" as const) : false,
      sortBy: donationsSortBy,
      sortOrder: donationsSortOrder,
    };
  }, [
    donationSourceFilter,
    selectedUserId,
    chartPeriod,
    dateFrom,
    dateTo,
    selectedCategory,
    selectedCampaign,
    donationsStatusFilter,
    donationsTypeFilter,
    donationLocaleFilter,
    donationCountryFilter,
    donationProviderFilter,
    donationsSortBy,
    donationsSortOrder,
  ]);

  /** What the report applies beyond the controls its form shows, and the one thing it cannot apply. */
  const exportNotes = useMemo(() => {
    const notes: string[] = [];
    const carried: string[] = [];
    if (donationSourceFilter !== "all") carried.push(dt("مصدر التبرع"));
    if (selectedUserId !== "all") carried.push(dt("المتبرع"));
    if (donationProviderFilter !== "all") carried.push(dt("بوابة الدفع"));
    for (const [label, value] of [[dt("الفئة"), selectedCategory], [dt("المشروع"), selectedCampaign], [dt("اللغة"), donationLocaleFilter], [dt("الدولة"), donationCountryFilter]] as const) {
      if (pickList(value).length > 1) carried.push(dt("{0} ({1} مختارة)", [label, pickList(value).length]));
    }
    if (carried.length) notes.push(dt("يطبّق التقرير أيضًا فلاتر الصفحة التالية: {0}.", [carried.join("، ")]));
    if (donationsSearch) notes.push(dt("البحث النصي في الجدول لا يُطبَّق على التقرير؛ سيشمل كل ما يطابق الفلاتر."));
    return notes;
  }, [donationSourceFilter, selectedUserId, donationProviderFilter, selectedCategory, selectedCampaign, donationLocaleFilter, donationCountryFilter, donationsSearch]);

  /** Filters currently narrowing the page; shown on the folded panel's toggle so a closed panel never hides one silently. */
  const activeHomeFilterCount = [
    selectedCategory !== "all", selectedCampaign !== "all", selectedUserId !== "all", donationSourceFilter !== "all",
    donationLocaleFilter !== "all", donationCountryFilter !== "all", donationProviderFilter !== "all",
    donationsStatusFilter !== "RESOLVED", donationsTypeFilter !== "all", chartMetric !== "amount",
  ].filter(Boolean).length;

  const exportCategoryOptions = useMemo(
    () => categories.map((c) => ({ value: c.id, label: c.name })),
    [categories]
  );
  const exportCampaignOptions = useMemo(
    () => campaigns.map((c) => ({ value: c.id, label: c.title })),
    [campaigns]
  );
  const exportCountryOptions = useMemo(
    () => countryOptions.map((c) => ({ value: c.code, label: c.code })),
    [countryOptions]
  );
  /** Every language the site is served in, each under its own name. The list used to stop at eight of nineteen. */
  const siteLocaleOptions = useMemo(
    () => SUPPORTED_LOCALES.map((code) => {
      let label: string = code.toUpperCase();
      try { label = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? label; } catch { /* keep the code */ }
      return { value: code as string, label };
    }),
    []
  );
  const exportLocaleOptions = siteLocaleOptions;

  // The statistics request feeds only the all-time band and the projects/categories split. While it loads,
  // or when it fails, those two say so in place; the indicators, chart, filters and list do not depend on it.
  const statsUnavailable = !loading && !stats;

  // Filtered and confirmed chart series also powers the primary metric cards.
  const scoped = summarizeScopedDonationChart(chartData);
  // One-time/recurring and paid/failed come from the same filtered series as the indicators, so they obey
  // every filter (source, type, status, donor). The projects/categories split still comes from the statistics
  // request, which has no source, type, status or donor filter; the page says so when one of those is set.
  const oneTimeTotal = scoped.oneTimeAmountUSD;
  const monthlyTotal = scoped.recurringAmountUSD;
  const splitIgnoresFilters = donationSourceFilter !== "all" || donationsTypeFilter !== "all" || donationsStatusFilter !== "RESOLVED" || selectedUserId !== "all";
  const revenueSplitData = [
    {
      name: dt("مشاريع"),
      value: stats?.campaignDonationsTotal ?? 0,
      count: stats?.campaignDonationsCount ?? 0,
      color: "#025EB8",
    },
    {
      name: dt("فئات"),
      value: stats?.categoryDonationsTotal ?? 0,
      count: stats?.categoryDonationsCount ?? 0,
      color: "#FA5D17",
    },
  ].filter((d) => d.value > 0 || d.count > 0);

  const typeSplitData = [
    {
      name: dt("مرة واحدة"),
      value: oneTimeTotal,
      count: scoped.oneTimeCount,
      color: "#025EB8",
    },
    {
      name: dt("دورية"),
      value: monthlyTotal,
      count: scoped.recurringCount,
      color: "#7C3AED",
    },
  ].filter((d) => d.value > 0 || d.count > 0);

  const paidFailedSplitData = [
    {
      name: dt("مدفوعة"),
      value: scoped.paidAmountUSD,
      count: scoped.paidCount,
      color: "#10B981",
    },
    {
      name: dt("فاشلة"),
      value: scoped.attemptedFailedAmountUSD,
      count: scoped.failedCount,
      color: "#F43F5E",
    },
  ].filter((d) => d.value > 0 || d.count > 0);

  return (
    <div className="min-h-0" dir={dashDir()}>
      <div className="space-y-6 sm:space-y-8 p-0 sm:p-4 md:p-6 lg:p-8 max-w-[1600px] mx-auto">
        <PageHeader
          title={dt("تحليل الإيرادات")}
          icon={LayoutDashboard}
          description={
            searchParams.get("userId") ? (
              <>
                {dt("عرض تبرعات: ")}
                <span className="font-medium text-slate-900 whitespace-normal break-words">
                  {users.find((u) => u.id === searchParams.get("userId"))?.name ||
                    users.find((u) => u.id === searchParams.get("userId"))?.email ||
                    dt("جاري التحميل...")}
                </span>
              </>
            ) : (
              dt("نظرة شاملة على الإيرادات، التبرعات والتحليلات")
            )
          }
        />





        {selectedUserId === "all" && loading && !stats && (
          <div className="h-40 animate-pulse rounded-2xl bg-slate-200" role="status" aria-label={dt("جاري التحميل...")} />
        )}
        {selectedUserId === "all" && statsUnavailable && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-200 bg-white p-4 text-sm text-rose-700">
            <span>{statsError || dt("لم تصل استجابة الإحصائيات. تحقق من الاتصال ثم أعد المحاولة.")}</span>
            <Button variant="outline" size="sm" onClick={() => { setLoading(true); void fetchStats(); }} className="gap-2">
              <RefreshCw className="h-4 w-4" />{dt("إعادة المحاولة")}
            </Button>
          </div>
        )}
        {selectedUserId === "all" && stats && (
          <MetricSummaryBand
            icon={Wallet}
            eyebrow={dt("إجمالي الإيرادات الناجحة")}
            badge={dt("كل الوقت")}
            value={stats?.paidRevenueAllTimeUnfiltered != null ? formatInSelectedCurrency(stats.paidRevenueAllTimeUnfiltered) : "—"}
            note={dt("لا تتأثر هذه القيمة ولا البطاقات المجاورة بالفترة أو التصفية المختارة أدناه.")}
            stats={[
              { label: dt("إيرادات شهرية متكررة (MRR)"), icon: Repeat, value: stats?.monthlyRecurringRevenueUnfiltered != null ? formatInSelectedCurrency(stats.monthlyRecurringRevenueUnfiltered) : "—" },
              { label: dt("عدد التبرعات الناجحة"), icon: HandCoins, value: stats?.paidCountAllTimeUnfiltered?.toLocaleString("en-US") ?? "—" },
              { label: dt("اشتراكات نشطة"), icon: Landmark, value: stats?.activeMonthlyCountUnfiltered?.toLocaleString("en-US") ?? "—" },
              { label: dt("إجمالي المستخدمين"), icon: Users, value: stats?.totalUsers?.toLocaleString("en-US") ?? "—" },
              { label: dt("متوسط التبرع"), icon: Calculator, value: stats?.paidRevenueAllTimeUnfiltered != null && (stats.paidCountAllTimeUnfiltered ?? 0) > 0 ? formatInSelectedCurrency(stats.paidRevenueAllTimeUnfiltered / stats.paidCountAllTimeUnfiltered!) : "—" },
            ]}
          />
        )}

        {/* Filters sit above the indicators, chart and list they control (they used to follow the chart). */}
        <Card className="border-border shadow-sm">
          <CardHeader className="py-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between flex-row-reverse">
              <CardTitle className="text-sm font-semibold text-slate-700 flex items-center gap-2 justify-end">
                <Search className="w-4 h-4 shrink-0" />
                <span>{dt("تصفية النتائج")}</span>
              </CardTitle>
              <DonationsFilterActions
                canEditDonations={canEditDonations}
                canExportReports={canExportReports}
                onCreateDonation={() => donationActions.openCreate()}
                onExportReport={() => setExportOpen(true)}
              />
            </div>
          </CardHeader>
          <CardContent className="pt-0 space-y-4" dir={dashDir()}>
            {/* Time span lives with the other filters rather than in a sticky bar of its own:
                one place to change what the page is showing, instead of two controls in two
                locations writing the same scope. */}
            <DashboardFilterBar
              // It renders its own card by default; nested inside this one it must drop that
              // chrome or the page shows a card inside a card.
              className="rounded-none border-0 bg-transparent p-0 shadow-none sm:p-0"
              periods={(Object.keys(PERIOD_LABELS) as ChartPeriod[]).map((p) => ({
                value: p,
                label: PERIOD_LABELS[p],
              }))}
              period={chartPeriod}
              onPeriodChange={(p) => {
                setChartPeriod(p);
                if (p === "custom") {
                  const endKey = istanbulTodayKey();
                  setDateTo(endKey);
                  setDateFrom(istanbulAddCalendarDaysKey(endKey, -30));
                } else {
                  setDateFrom("");
                  setDateTo("");
                }
              }}
              customValue={"custom" as ChartPeriod}
              dateFrom={dateFrom}
              dateTo={dateTo}
              onDateFromChange={setDateFrom}
              onDateToChange={setDateTo}
              activeFilters={[
                selectedCategory !== "all" && {
                  id: "category",
                  label: dt("الفئة"),
                  value: pickList(selectedCategory).map((id) => categories.find((c) => c.id === id)?.name ?? id).join("، "),
                  onClear: () => setSelectedCategory("all"),
                },
                selectedCampaign !== "all" && {
                  id: "campaign",
                  label: dt("المشروع"),
                  value: pickList(selectedCampaign).map((id) => campaigns.find((c) => c.id === id)?.title ?? id).join("، "),
                  onClear: () => setSelectedCampaign("all"),
                },
                selectedUserId !== "all" && {
                  id: "donor",
                  label: dt("المتبرع"),
                  value:
                    users.find((u) => u.id === selectedUserId)?.name ||
                    users.find((u) => u.id === selectedUserId)?.email ||
                    selectedUserId,
                  onClear: () => setSelectedUserId("all"),
                },
              ].filter(Boolean) as ActiveFilterChip[]}
              onClearAll={
                homeFiltersAreModified({
                  categoryId: selectedCategory, campaignId: selectedCampaign,
                  userId: selectedUserId, period: chartPeriod, dateFrom, dateTo,
                  locale: donationLocaleFilter, country: donationCountryFilter,
                  provider: donationProviderFilter, source: donationSourceFilter, status: donationsStatusFilter,
                  donationType: donationsTypeFilter, donationSearch: donationsSearch,
                })
                  ? () => {
                      setSelectedCategory("all");
                      setSelectedCampaign("all");
                      setSelectedUserId("all");
                      setChartPeriod("month");
                      setDateFrom("");
                      setDateTo("");
                      setDonationLocaleFilter("all");
                      setDonationCountryFilter("all");
                      setDonationProviderFilter("all");
                      setDonationSourceFilter("all");
                      setDonationsStatusFilter("RESOLVED");
                      setDonationsTypeFilter("all");
                      setDonationsSearch("");
                      setUsersSearchInput("");
                      setUsersSearchCommitted("");
                      setDonationsPage(1);
                    }
                  : undefined
              }
            />
            {/* The period stays in view; the ten filters and the saved views fold away and open on request
                (owner decision, 2026-12-07). The toggle says how many filters are narrowing the page. */}
            <DashboardFilterPanel collapseOnDesktop activeCount={activeHomeFilterCount}>


<div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">


  {/* Saved views and campaign for this result */}
  <div className="col-span-full flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-slate-200 bg-slate-50 p-2 text-xs">
    <select value={activeViewId} onChange={(e) => { setActiveViewId(e.target.value); const v = savedViews.find((x) => x.id === e.target.value); if (v) applyView(v); }} className="h-8 rounded border border-slate-200 bg-white px-2">
      <option value="">{dt("العروض المحفوظة…")}</option>
      {savedViews.map((v) => <option key={v.id} value={v.id}>{v.name}{v.shared ? ` · ${dt("مشترك")}` : ""}{!v.mine && v.ownerName ? ` (${v.ownerName})` : ""}</option>)}
    </select>
    <button type="button" onClick={() => void saveView()} className="h-8 rounded border border-slate-300 bg-white px-3 hover:bg-slate-100">💾 {dt("حفظ الفلاتر")}</button>
    {savedViews.find((x) => x.id === activeViewId)?.mine ? <button type="button" onClick={() => void deleteView()} className="h-8 rounded px-2 text-slate-500 hover:text-red-600">{dt("حذف العرض")}</button> : null}
    <span className="flex-1" />
    <button type="button" onClick={campaignForResult} className="h-8 rounded bg-emerald-700 px-3 font-bold text-white">📣 {dt("حملة لمتبرعي هذه النتيجة")}</button>
  </div>

  {/* Category — several at once (2026-11-21) */}
  <MultiPick label={dt("الفئة")} allLabel={dt("جميع الفئات")} selected={pickList(selectedCategory)}
    options={categories.map((c) => ({ value: c.id, label: c.name }))}
    onChange={(next) => {
      setSelectedCategory(pickValue(next));
      if (next.length) setSelectedCampaign((cur) => pickValue(pickList(cur).filter((id) => { const c = campaigns.find((item) => item.id === id); return !c || next.some((cid) => dashboardCampaignBelongsToCategory(c, cid)); })));
    }} />

  {/* Campaign — several at once; limited to the chosen categories */}
  <MultiPick label={dt("المشروع")} allLabel={dt("جميع المشاريع")} selected={pickList(selectedCampaign)} onChange={(next) => setSelectedCampaign(pickValue(next))}
    options={campaigns.filter((c) => { const cats = pickList(selectedCategory); return cats.length === 0 || cats.some((cid) => dashboardCampaignBelongsToCategory(c, cid)); }).map((c) => ({ value: c.id, label: c.title }))} />

  {/* Show donor selector again after the URL donor filter is cleared. */}
  {selectedUserId === "all" && (
    <div className="space-y-1 text-start">
      <label className="text-[11px] font-semibold text-slate-600">
        {dt("المتبرع")}</label>
      <Select
        value={selectedUserId}
        onValueChange={(v) => {
          setSelectedUserId(v);
          if (v === "all") {
            setUsersSearchInput("");
            setUsersSearchCommitted("");
            setUsers([]);
          }
        }}
      >
        <SelectTrigger className="w-full h-10 px-3 text-[13px] rounded-lg border-slate-200 bg-white shadow-sm transition-colors hover:border-slate-300 focus:border-brand focus:ring-2 focus:ring-brand/15">
          <SelectValue placeholder={dt("اختر المستخدم")} />
        </SelectTrigger>
        <SelectContent>
          <div className="p-2 border-b border-slate-100 flex gap-1.5 flex-row-reverse items-center">
            <Input
              placeholder={dt("بحث… ثم Enter أو زر البحث")}
              value={usersSearchInput}
              onChange={(e) => setUsersSearchInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitUsersSearch();
                }
              }}
              className="w-full h-8 text-xs flex-1 min-w-0"
            />
            <button
              type="button"
              title={dt("بحث")}
              disabled={usersSearchLoading}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                commitUsersSearch();
              }}
              className="shrink-0 h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-50"
            >
              {usersSearchLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500" />
              ) : (
                <Search className="w-3.5 h-3.5 text-slate-600" />
              )}
            </button>
          </div>
          <SelectItem value="all" className="text-xs">{dt("الكل")}</SelectItem>
          {users.map((u) => (
            <SelectItem key={u.id} value={u.id} className="text-xs">
              {u.name || u.email}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )}

  {/* Chart Metric */}
  <div className="space-y-1 text-start">
    <label className="text-[11px] font-semibold text-slate-600">
      {dt("القيمة")}</label>
    <Select value={chartMetric} onValueChange={(v) => setChartMetric(v as ChartMetric)}>
      <SelectTrigger className="w-full h-10 px-3 text-[13px] rounded-lg border-slate-200 bg-white shadow-sm transition-colors hover:border-slate-300 focus:border-brand focus:ring-2 focus:ring-brand/15">
        <SelectValue placeholder={dt("اختر القيمة")} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="amount" className="text-xs">{dt("المبلغ")}</SelectItem>
        <SelectItem value="teamSupport" className="text-xs">{dt("دعم الفريق")}</SelectItem>
        <SelectItem value="fees" className="text-xs">{dt("الرسوم")}</SelectItem>
      </SelectContent>
    </Select>
  </div>

  {/* Donation source — several at once */}
  <MultiPick label={dt("مصدر التبرع")} allLabel={dt("كل المصادر")} selected={pickList(donationSourceFilter)} onChange={(next) => setDonationSourceFilter(pickValue(next))}
    options={[["facebook", "فيسبوك"], ["instagram", "إنستغرام"], ["whatsapp", "واتساب"], ["email", "البريد الإلكتروني"], ["google_ads", "إعلانات Google"], ["google_search", "بحث Google"], ["tiktok", "تيك توك"], ["direct", "مباشر"], ["other", "أخرى"], ["unknown", "غير معروف"]].map(([v, l]) => ({ value: v, label: dt(l) }))} />

  {/* Site language — several at once */}
  <MultiPick label={dt("لغة الموقع (التبرع)")} allLabel={dt("كل اللغات")} selected={pickList(donationLocaleFilter)} onChange={(next) => setDonationLocaleFilter(pickValue(next))}
    options={[...siteLocaleOptions, { value: "__unset", label: dt("غير محدد") }]} />

  {/* Donor country — several at once */}
  <MultiPick label={dt("الدولة")} allLabel={dt("كل الدول")} selected={pickList(donationCountryFilter)} onChange={(next) => setDonationCountryFilter(pickValue(next))}
    options={[...countryOptions.map((c) => ({ value: c.code, label: getCountryDisplayNameFromCode(c.code, locale || "ar"), count: c.count })), ...(countryUnsetCount > 0 ? [{ value: "__unset", label: dt("غير محدد"), count: countryUnsetCount }] : [])]} />

  {/* Payment gateway — several at once */}
  <MultiPick label={dt("بوابة الدفع")} allLabel={dt("كل البوابات")} selected={pickList(donationProviderFilter)} onChange={(next) => setDonationProviderFilter(pickValue(next))}
    options={[...DONATION_PROVIDER_OPTIONS.map((o) => ({ value: o.value, label: o.value === "BANK_TRANSFER" ? dt("تحويل بنكي") : o.label })), { value: "__unset", label: dt("غير محدد") }]} />
  <div className="space-y-1 text-start">
    <label className="text-[11px] font-semibold text-slate-600">
      {dt("حالة التبرع")}</label>
    <Select value={donationsStatusFilter} onValueChange={(v) => setDonationsStatusFilter(v as typeof donationsStatusFilter)}>
      <SelectTrigger className="w-full h-10 px-3 text-[13px] rounded-lg border-slate-200 bg-white shadow-sm transition-colors hover:border-slate-300 focus:border-brand focus:ring-2 focus:ring-brand/15">
        <SelectValue placeholder={dt("الحالة")} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="RESOLVED" className="text-xs">{dt("ناجح وفاشل فقط")}</SelectItem>
        <SelectItem value="PAID" className="text-xs">{dt("ناجح")}</SelectItem>
        <SelectItem value="FAILED" className="text-xs">{dt("فاشل")}</SelectItem>
        <SelectItem value="PENDING" className="text-xs">{dt("محاولات بحاجة لتحقق")}</SelectItem>
        <SelectItem value="all" className="text-xs">{dt("كل الحالات (مع غير المحسومة)")}</SelectItem>
      </SelectContent>
    </Select>
  </div>

  {/* Donation Type Filter (ONE_TIME / MONTHLY) */}
  <div className="space-y-1 text-start">
    <label className="text-[11px] font-semibold text-slate-600">
      {dt("نوع التبرع")}</label>
    <Select value={donationsTypeFilter} onValueChange={(v) => setDonationsTypeFilter(v as typeof donationsTypeFilter)}>
      <SelectTrigger className="w-full h-10 px-3 text-[13px] rounded-lg border-slate-200 bg-white shadow-sm transition-colors hover:border-slate-300 focus:border-brand focus:ring-2 focus:ring-brand/15">
        <SelectValue placeholder={dt("النوع")} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all" className="text-xs">{dt("كل الأنواع")}</SelectItem>
        <SelectItem value="ONE_TIME" className="text-xs">{dt("لمرة واحدة")}</SelectItem>
        <SelectItem value="MONTHLY" className="text-xs">{dt("دوري")}</SelectItem>
      </SelectContent>
    </Select>
  </div>

</div>

</DashboardFilterPanel>
          </CardContent>



        </Card>

        <section className="space-y-3" aria-label={dt("المؤشرات الأساسية")}>
          {chartError ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-white p-4 text-sm text-rose-700">
              {dt("تعذر تحميل بيانات الفلتر الحالية. لن نعرض أرقامًا قديمة على أنها نتائج جديدة.")}
              <Button variant="outline" size="sm" className="ms-3" onClick={() => void fetchChartData()}>{dt("إعادة المحاولة")}</Button>
            </div>
          ) : (
            <HomeDonationSummary
              scoped={scoped}
              loading={chartLoading}
              periodLabel={PERIOD_LABELS[chartPeriod]}
              today={{ scoped: summarizeScopedDonationChart(todayData), loading: todayLoading, error: todayError }}
              newRecurring={newRecurring}
              onRefresh={refreshAfterDonationMutation}
            />
          )}
        </section>

        {/* التحليلات */}
        <section className="space-y-4">
          <Card className="border-border shadow-sm">
            <CardContent className="pt-6">
              <Tabs defaultValue="time-series" className="w-full" dir={dashDir()}>


                <TabsContent value="time-series" className="mt-0" dir={dashDir()}>
                  <div className="h-[400px] w-full">
                    {chartLoading ? (
                      <div className="h-full flex items-center justify-center bg-slate-50 rounded-lg">
                        <Loader2 className="w-9 h-9 animate-spin text-brand" />
                      </div>
                    ) : chartView === "bar" ? (
                      chartMetric === "amount" ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={displayChartData}
                            barCategoryGap="16%"
                            barGap={6}
                            margin={{ top: 10, right: 24, left: 10, bottom: 0 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} />
                            <XAxis
                              dataKey="date"
                              tick={{ fill: CHART_COLORS.text, fontSize: 12 }}
                              tickFormatter={(v) =>
                                formatIstanbulDateKeyLabel(v, dashIntl("ar-EG"), {
                                  day: "numeric",
                                  month: "short",
                                })
                              }
                              interval="preserveStartEnd"
                            />
                            <YAxis
                              tick={{ fill: CHART_COLORS.text, fontSize: 11 }}
                              tickFormatter={(v) => formatInSelectedCurrency(Number(v), true)}
                              width={76}
                              domain={[0, "auto"]}
                            />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: "#fff",
                                border: "1px solid #E2E8F0",
                                borderRadius: "8px",
                                boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                              }}
                              labelFormatter={(v) =>
                                formatIstanbulDateKeyLabel(v, dashIntl("ar-EG"), {
                                  weekday: "long",
                                  year: "numeric",
                                  month: "long",
                                  day: "numeric",
                                })
                              }
                              formatter={(value: number, name: string) => {
                                if (name === "amountOneTime") return [formatInSelectedCurrency(Number(value), true), dt("مبلغ مرة واحدة")];
                                if (name === "amountMonthly") return [formatInSelectedCurrency(Number(value), true), dt("مبلغ شهري")];
                                if (name === "amountFailed") return [formatInSelectedCurrency(Number(value), true), dt("مبلغ فاشل")];
                                return [formatInSelectedCurrency(Number(value), true), name];
                              }}
                              content={({ active, payload, label }) => {
                                if (!active || !payload?.length) return null;
                                const point = displayChartData.find((d) => d.date === label);
                                const isAmount = (key: string) => key === "amountOneTime" || key === "amountMonthly" || key === "amountFailed" || key === "مبلغ مرة واحدة" || key === "مبلغ شهري" || key === "مبلغ فاشل";
                                return (
                                  <div className="rounded-lg border border-border bg-card px-3 py-2 shadow-sm">
                                    <p className="text-sm font-medium text-slate-700 mb-1.5">
                                      {label ? formatIstanbulDateKeyLabel(String(label), dashIntl("ar-EG"), { weekday: "long", year: "numeric", month: "long", day: "numeric" }) : ""}
                                    </p>
                                    {payload.map((entry) => {
                                      const dataKey = (entry as { dataKey?: string }).dataKey ?? entry.name;
                                      const showAsMoney = isAmount(String(dataKey)) || isAmount(String(entry.name));
                                      return (
                                        <p key={String(entry.name)} className="text-sm text-slate-600" style={{ color: entry.color }}>
                                          {entry.name}: {showAsMoney ? formatInSelectedCurrency(Number(entry.value), true) : String(entry.value)}
                                        </p>
                                      );
                                    })}
                                    {point != null && (
                                      <>
                                        <p className="text-sm font-medium text-slate-700 mt-1.5 pt-1 border-t border-slate-100">
                                          {dtx("الإجمالي: {0}", [formatInSelectedCurrency(Number(point.amountUSD ?? 0), true)])}
                                        </p>
                                        <p className="text-sm text-slate-500 mt-0.5">
                                          {dtx("عدد التبرعات: {0}", [Math.round(Number(point.count))])}
                                        </p>
                                      </>
                                    )}
                                  </div>
                                );
                              }}
                            />
                            <Legend wrapperStyle={{ paddingTop: 14 }} />
                            <Bar
                              dataKey="amountOneTime"
                              fill="#025EB8"
                              radius={[4, 4, 0, 0]}
                              maxBarSize={32}
                              name={dt("مبلغ مرة واحدة")}
                            />
                            <Bar
                              dataKey="amountMonthly"
                              fill="#7C3AED"
                              radius={[4, 4, 0, 0]}
                              maxBarSize={32}
                              name={dt("مبلغ شهري")}
                            />
                            {showFailed && (
                              <Bar
                                dataKey="amountFailed"
                                fill="#F43F5E"
                                radius={[4, 4, 0, 0]}
                                maxBarSize={32}
                                name={dt("مبلغ فاشل")}
                              />
                            )}
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={displayChartData}
                            barCategoryGap="20%"
                            barGap={8}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} />
                            <XAxis
                              dataKey="date"
                              tick={{ fill: CHART_COLORS.text, fontSize: 12 }}
                              tickFormatter={(v) =>
                                formatIstanbulDateKeyLabel(v, dashIntl("ar-EG"), {
                                  day: "numeric",
                                  month: "short",
                                })
                              }
                              interval="preserveStartEnd"
                            />
                            <YAxis
                              yAxisId="amount"
                              orientation="left"
                              tick={{ fill: CHART_COLORS.text, fontSize: 11 }}
                              tickFormatter={(v) => formatInSelectedCurrency(Number(v), true)}
                              width={76}
                              domain={[0, "auto"]}
                            />
                            <YAxis
                              yAxisId="count"
                              orientation="right"
                              tick={{ fill: CHART_COLORS.text, fontSize: 11 }}
                              tickFormatter={(v) => String(Math.round(Number(v)))}
                              domain={[0, "auto"]}
                            />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: "#fff",
                                border: "1px solid #E2E8F0",
                                borderRadius: "8px",
                                boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                              }}
                              labelFormatter={(v) =>
                                formatIstanbulDateKeyLabel(v, dashIntl("ar-EG"), {
                                  weekday: "long",
                                  year: "numeric",
                                  month: "long",
                                  day: "numeric",
                                })
                              }
                              formatter={(value: number, name: string) => {
                                if (name === "count" || name === "عدد التبرعات") return [String(Math.round(Number(value))), "عدد التبرعات"];
                                if (chartMetric === "teamSupport") return [formatInSelectedCurrency(Number(value), true), dt("دعم الفريق")];
                                if (chartMetric === "fees") return [formatInSelectedCurrency(Number(value), true), dt("الرسوم")];
                                return [String(Math.round(Number(value))), dt("العدد")];
                              }}
                            />
                            <Legend wrapperStyle={{ paddingTop: 14 }} />
                            <Bar
                              yAxisId="amount"
                              dataKey={chartMetric}
                              fill={chartMetric === "teamSupport" ? "#F59E0B" : "#F97316"}
                              radius={[4, 4, 0, 0]}
                              maxBarSize={36}
                              name={chartMetric === "teamSupport" ? "دعم الفريق" : "الرسوم"}
                            />
                            <Line
                              yAxisId="count"
                              type="monotone"
                              dataKey="count"
                              stroke="#10B981"
                              strokeWidth={2}
                              dot={false}
                              name={dt("عدد التبرعات")}
                            />
                          </ComposedChart>
                        </ResponsiveContainer>
                      )
                    ) : chartView === "line" ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={displayChartData}>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={CHART_COLORS.grid}
                          />
                          <XAxis
                            dataKey="date"
                            tick={{ fill: CHART_COLORS.text, fontSize: 12 }}
                            tickFormatter={(v) =>
                              formatIstanbulDateKeyLabel(v, dashIntl("ar-EG"), {
                                day: "numeric",
                                month: "short",
                              })
                            }
                            interval="preserveStartEnd"
                          />
                          <YAxis
                            yAxisId="amount"
                            orientation="right"
                            tick={{ fill: CHART_COLORS.text, fontSize: 11 }}
                            tickFormatter={(v) => formatInSelectedCurrency(Number(v), true)}
                              width={76}
                          />
                          <YAxis
                            yAxisId="count"
                            orientation="left"
                            tick={{ fill: CHART_COLORS.text, fontSize: 11 }}
                            tickFormatter={(v) => String(Math.round(Number(v)))}
                            domain={[0, "auto"]}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#fff",
                              border: "1px solid #E2E8F0",
                              borderRadius: "8px",
                              boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                            }}
                            labelFormatter={(v) =>
                              formatIstanbulDateKeyLabel(v, dashIntl("ar-EG"), {
                                weekday: "long",
                                year: "numeric",
                                month: "long",
                                day: "numeric",
                              })
                            }
                            formatter={(value: number, name: string) => {
                              if (name === "count" || name === "عدد التبرعات") return [String(Math.round(Number(value))), "عدد التبرعات"];
                              if (chartMetric === "amount") return [formatInSelectedCurrency(Number(value), true), dt("المبلغ")];
                              if (chartMetric === "teamSupport") return [formatInSelectedCurrency(Number(value), true), dt("دعم الفريق")];
                              if (chartMetric === "fees") return [formatInSelectedCurrency(Number(value), true), dt("الرسوم")];
                              return [String(Math.round(Number(value))), dt("العدد")];
                            }}
                          />
                          <Legend wrapperStyle={{ paddingTop: 14 }} />
                          <Line
                            yAxisId="amount"
                            type="monotone"
                            dataKey={chartMetric === "amount" ? "amountUSD" : chartMetric}
                            stroke={
                              chartMetric === "amount"
                                ? "#025EB8"
                                : chartMetric === "teamSupport"
                                  ? "#F59E0B"
                                  : "#F97316"
                            }
                            strokeWidth={2}
                            dot={false}
                            name={
                              chartMetric === "amount"
                                ? "المبلغ"
                                : chartMetric === "teamSupport"
                                  ? "دعم الفريق"
                                  : "الرسوم"
                            }
                          />
                          <Line
                            yAxisId="count"
                            type="monotone"
                            dataKey="count"
                            stroke="#10B981"
                            strokeWidth={2}
                            dot={false}
                            name={dt("عدد التبرعات")}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={displayChartData}>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={CHART_COLORS.grid}
                          />
                          <XAxis
                            dataKey="date"
                            tick={{ fill: CHART_COLORS.text, fontSize: 12 }}
                            tickFormatter={(v) =>
                              formatIstanbulDateKeyLabel(v, dashIntl("ar-EG"), {
                                day: "numeric",
                                month: "short",
                              })
                            }
                            interval="preserveStartEnd"
                          />
                          <YAxis
                            yAxisId="amount"
                            orientation="right"
                            tick={{ fill: CHART_COLORS.text, fontSize: 11 }}
                            tickFormatter={(v) => formatInSelectedCurrency(Number(v), true)}
                              width={76}
                          />
                          <YAxis
                            yAxisId="count"
                            orientation="left"
                            tick={{ fill: CHART_COLORS.text, fontSize: 11 }}
                            tickFormatter={(v) => String(Math.round(Number(v)))}
                            domain={[0, "auto"]}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#fff",
                              border: "1px solid #E2E8F0",
                              borderRadius: "8px",
                              boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                            }}
                            labelFormatter={(v) =>
                              formatIstanbulDateKeyLabel(v, dashIntl("ar-EG"), {
                                weekday: "long",
                                year: "numeric",
                                month: "long",
                                day: "numeric",
                              })
                            }
                            formatter={(value: number, name: string) => {
                              if (name === "count" || name === "عدد التبرعات") return [String(Math.round(Number(value))), "عدد التبرعات"];
                              if (chartMetric === "amount") return [formatInSelectedCurrency(Number(value), true), dt("المبلغ")];
                              if (chartMetric === "teamSupport") return [formatInSelectedCurrency(Number(value), true), dt("دعم الفريق")];
                              if (chartMetric === "fees") return [formatInSelectedCurrency(Number(value), true), dt("الرسوم")];
                              return [String(Math.round(Number(value))), dt("العدد")];
                            }}
                          />
                          <Legend wrapperStyle={{ paddingTop: 14 }} />
                          <Area
                            yAxisId="amount"
                            type="monotone"
                            dataKey={chartMetric === "amount" ? "amountUSD" : chartMetric}
                            stroke={
                              chartMetric === "amount"
                                ? "#025EB8"
                                : chartMetric === "teamSupport"
                                  ? "#F59E0B"
                                  : "#F97316"
                            }
                            fill={
                              chartMetric === "amount"
                                ? "#60A5FA"
                                : chartMetric === "teamSupport"
                                  ? "#FCD34D"
                                  : "#FDBA74"
                            }
                            fillOpacity={0.4}
                            strokeWidth={2}
                            name={
                              chartMetric === "amount"
                                ? "المبلغ"
                                : chartMetric === "teamSupport"
                                  ? "دعم الفريق"
                                  : "الرسوم"
                            }
                          />
                          <Line
                            yAxisId="count"
                            type="monotone"
                            dataKey="count"
                            stroke="#10B981"
                            strokeWidth={2}
                            dot={false}
                            name={dt("عدد التبرعات")}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="split" className="mt-0" dir={dashDir()}>
                  <Tabs defaultValue="paid-failed" className="w-full" dir={dashDir()}>
                    <TabsList className="bg-slate-100 p-1 rounded-lg mb-4 inline-flex flex-row-reverse">
                      <TabsTrigger
                        value="campaign-category"
                        className="data-[state=active]:bg-card data-[state=active]:shadow-sm text-sm"
                      >
                        {dt("مشاريع vs فئات")}</TabsTrigger>
                      <TabsTrigger
                        value="one-time-monthly"
                        className="data-[state=active]:bg-card data-[state=active]:shadow-sm text-sm"
                      >
                        {dt("مرة واحدة vs شهرية")}</TabsTrigger>
                      <TabsTrigger
                        value="paid-failed"
                        className="data-[state=active]:bg-card data-[state=active]:shadow-sm text-sm"
                      >
                        {dt("مقبول vs فاشل")}</TabsTrigger>
                    </TabsList>
                    <TabsContent value="campaign-category" className="mt-0">
                      {splitIgnoresFilters ? (
                        <p role="note" className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-start text-xs text-amber-900">
                          {dt("هذا التوزيع لا يطبّق فلاتر المصدر والنوع والحالة والمتبرع؛ يطبّق الفترة والفئة والمشروع واللغة والدولة والبوابة فقط.")}
                        </p>
                      ) : null}
                      <div className="h-[340px] w-full flex items-center justify-center">
                        {revenueSplitData.length > 0 ? (
                          <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                              <Pie
                                data={revenueSplitData}
                                cx="50%"
                                cy="50%"
                                innerRadius={70}
                                outerRadius={110}
                                paddingAngle={2}
                                dataKey="value"
                                nameKey="name"
                                label={false}
                              >
                                {revenueSplitData.map((entry) => (
                                  <Cell key={entry.name} fill={entry.color} />
                                ))}
                              </Pie>
                              <Tooltip
                                formatter={(value: number, _name: string, props: { payload?: { count?: number } }) => {
                                  const count = props?.payload?.count ?? 0;
                                  return [
                                    dt("{0}  عدد: {1}", [formatMoney(Number(value), undefined, undefined, true), count]),
                                    dt("المبلغ / العدد"),
                                  ];
                                }}
                              />
                              <Legend content={DashboardPieLegendByValue as never} />
                            </PieChart>
                          </ResponsiveContainer>
                        ) : (
                          <p className="text-slate-500">{dt("لا توجد بيانات")}</p>
                        )}
                      </div>
                    </TabsContent>
                    <TabsContent value="one-time-monthly" className="mt-0" dir={dashDir()}>
                      <div className="h-[340px] w-full flex items-center justify-center">
                        {typeSplitData.length > 0 ? (
                          <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                              <Pie
                                data={typeSplitData}
                                cx="50%"
                                cy="50%"
                                innerRadius={70}
                                outerRadius={110}
                                paddingAngle={2}
                                dataKey="value"
                                nameKey="name"
                                label={false}
                              >
                                {typeSplitData.map((entry) => (
                                  <Cell key={entry.name} fill={entry.color} />
                                ))}
                              </Pie>
                              <Tooltip
                                formatter={(value: number, _name: string, props: { payload?: { count?: number } }) => {
                                  const count = props?.payload?.count ?? 0;
                                  return [
                                    dt("{0}  عدد: {1}", [formatMoney(Number(value), undefined, undefined, true), count]),
                                    dt("المبلغ / العدد"),
                                  ];
                                }}
                              />
                              <Legend content={DashboardPieLegendByValue as never} />
                            </PieChart>
                          </ResponsiveContainer>
                        ) : (
                          <p className="text-slate-500">{dt("لا توجد بيانات")}</p>
                        )}
                      </div>
                    </TabsContent>
                    <TabsContent value="paid-failed" className="mt-0" dir={dashDir()}>
                      <div className="h-[340px] w-full flex items-center justify-center">
                        {paidFailedSplitData.length > 0 ? (
                          <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                              <Pie
                                data={paidFailedSplitData}
                                cx="50%"
                                cy="50%"
                                innerRadius={70}
                                outerRadius={110}
                                paddingAngle={2}
                                dataKey="count"
                                nameKey="name"
                                label={false}
                              >
                                {paidFailedSplitData.map((entry) => (
                                  <Cell key={entry.name} fill={entry.color} />
                                ))}
                              </Pie>
                              <Tooltip
                                formatter={(value: number, _name: string, props: { payload?: { value?: number; count?: number } }) => {
                                  const amount = props?.payload?.value ?? 0;
                                  return [
                                    dt("عدد: {0}{1}", [value, amount > 0 ? `  ${formatMoney(Number(amount), undefined, undefined, true)}` : ""]),
                                    dt("التبرعات"),
                                  ];
                                }}
                              />
                              <Legend content={DashboardPieLegendByCount as never} />
                            </PieChart>
                          </ResponsiveContainer>
                        ) : (
                          <p className="text-slate-500">{dt("لا توجد بيانات")}</p>
                        )}
                      </div>
                    </TabsContent>
                  </Tabs>
                </TabsContent>
                <div className="flex items-center gap-4 mt-6 flex-row-reverse flex-wrap">
                  <TabsList className="bg-slate-100 p-1 rounded-lg flex-row-reverse h-auto flex-wrap max-w-full">
                    <TabsTrigger
                      value="split"
                      className="data-[state=active]:bg-card data-[state=active]:shadow-sm gap-2"
                    >
                      <PieChartIcon className="w-4 h-4" />
                      {dt("توزيع الإيرادات")}</TabsTrigger>
                    <TabsTrigger
                      value="time-series"
                      className="data-[state=active]:bg-card data-[state=active]:shadow-sm gap-2"
                    >
                      <BarChart3 className="w-4 h-4" />
                      {dt("التبرعات عبر الزمن")}</TabsTrigger>
                  </TabsList>
                  <Select value={chartView} onValueChange={(v) => setChartView(v as ChartViewType)}>
                    <SelectTrigger className="h-8 w-[120px] px-2 text-xs rounded-lg border-slate-200 bg-white" aria-label={dt("نوع الرسم")}>
                      <SelectValue placeholder={dt("نوع الرسم")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="bar" className="text-xs">{dt("أعمدة")}</SelectItem>
                      <SelectItem value="line" className="text-xs">{dt("خط")}</SelectItem>
                      <SelectItem value="area" className="text-xs">{dt("منطقة")}</SelectItem>
                    </SelectContent>
                  </Select>
                  {chartView === "bar" && chartMetric === "amount" && (
                    <button
                      type="button"
                      onClick={() => setShowFailed((p) => !p)}
                      className={cn(
                        "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors",
                        showFailed
                          ? "bg-red-50 border-red-200 text-red-600"
                          : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                      )}
                    >
                      <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: showFailed ? "#F43F5E" : "#94A3B8" }} />
                      {showFailed ? dt("إخفاء الفاشلة") : dt("إظهار الفاشلة")}
                    </button>
                  )}
                </div>
              </Tabs>
            </CardContent>
          </Card>
        </section>

        {/* التبرعات */}
        <section className="space-y-4">
          <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wider text-start">
            {dt("التبرعات")}</h2>
          <Card className="border-border shadow-sm">
            <CardHeader className="border-b border-slate-100 py-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 flex-row-reverse">
                <div className="text-start space-y-1">
                  <CardTitle className="text-base font-semibold text-slate-900">
                    {dt("أحدث التبرعات")}</CardTitle>
                </div>
                <div className="flex flex-col sm:flex-row gap-2 sm:items-center shrink-0">
                <DonorSearchInput
                  value={donationsSearch}
                  onCommit={setDonationsSearch}
                  loading={donationsLoading}
                  placeholder={dt("بحث بالاسم أو الهاتف أو البريد أو آخر 4 أرقام من الكارت…")}
                />
                <Select
                  value={`${donationsSortBy}-${donationsSortOrder}`}
                  onValueChange={(v) => {
                    const [by, order] = v.split("-") as ["date" | "amount", "asc" | "desc"];
                    setDonationsSortBy(by);
                    setDonationsSortOrder(order);
                  }}
                >
                  <SelectTrigger className="w-full sm:w-[200px] h-9 border-slate-200 bg-slate-50/50" dir={dashDir()}>
                    <SelectValue placeholder={dt("ترتيب")} />
                  </SelectTrigger>
                  <SelectContent dir={dashDir()}>
                    <SelectItem value="date-desc">{dt("الأحدث أولاً")}</SelectItem>
                    <SelectItem value="date-asc">{dt("الأقدم أولاً")}</SelectItem>
                    <SelectItem value="amount-desc">{dt("الأعلى مبلغاً")}</SelectItem>
                    <SelectItem value="amount-asc">{dt("الأقل مبلغاً")}</SelectItem>
                  </SelectContent>
                </Select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="dashboard-donation-table overflow-x-auto overscroll-x-contain" dir={dashDir()}>
                <table className="w-full text-xs text-start leading-snug">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50">
                      <th className="text-start py-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        {dt("المتبرع")}</th>
                      <th className="text-start py-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                        {dt("التبرع")}</th>
                      <th className="text-start py-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        {dt("الحالة")}</th>
                      <th className="text-start py-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        {dt("البوابة")}</th>
                      <th className="text-start py-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 min-w-[100px] max-w-[130px]">
                        <span title={dt("دولة حساب المتبرع أو رمز هاتفه وقت التبرع؛ اسم الحملة الإعلانية لا يحدد دولته.")}>{dt("دولة المتبرع")}</span></th>
                      <th className="px-3 py-3 text-start text-[11px] font-semibold text-slate-500">{dt("اللغة")}</th>
                      <th className="text-start py-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                        {dt("دعم الفريق")}</th>
                      <th className="text-start py-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        {dt("النوع")}</th>
                      <th className="text-start py-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                        {dt("مصدر التبرع")}</th>
                      <th className="text-start py-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 max-w-[110px]">
                        {dt("المشروع / الفئة")}</th>
                      <th className="text-start py-3 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 whitespace-nowrap">
                        {dt("تاريخ التحصيل / المحاولة")}</th>
                      <th className="px-3 py-3 text-start">{dt("عرض")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {donationsLoading && donations.length === 0 ? (
                      <tr>
                        <td colSpan={12} className="py-12 text-center">
                          <Loader2 className="w-8 h-8 animate-spin mx-auto text-slate-400" />
                        </td>
                      </tr>
                    ) : !donationsFetchedOnce ? (
                      <tr>
                        <td colSpan={12} className="py-12 text-center text-slate-500">
                          {dt("جاري التحميل...")}</td>
                      </tr>
                    ) : donations.length === 0 ? (
                      <tr>
                        <td colSpan={12} className="py-12 text-center text-slate-500">
                          {dt("لا توجد تبرعات تطابق التصفية")}</td>
                      </tr>
                    ) : (
                      donations.map((d) => (
                        <tr
                          key={d.id}
                          onContextMenu={(e) => donationActions.onContextMenu(e, d)}
                          className="border-b border-slate-100 hover:bg-slate-50/60 transition-colors"
                        >
                          <td className="py-2.5 px-3">
                            <button
                              type="button"
                              onClick={() => d.donor?.id && openUserProfile(d.donor.id)}
                              className="text-start w-full max-w-[200px] rounded-md -mx-0.5 px-0.5 py-0 hover:bg-slate-100/80 transition-colors cursor-pointer border-0 bg-transparent"
                            >
                              <p className="font-medium text-slate-900">
                                {d.donor?.name || "—"}
                                <DonorAccountBadge status={d.donor?.accountStatus} />
                              </p>
                              {d.donor?.email && (
                                <p className="text-[10px] text-slate-500 truncate max-w-[160px]">
                                  {d.donor.email}
                                </p>
                              )}
                            </button>
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-800" dir={dashDir()}>
                            <span dir="ltr">
                              {formatMoney(donationDisplayTotalLocal(d), d.currency, d.amountUSD ?? undefined)}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <DonationFinancialStatus donation={d} onFailure={() => openDonationDetails("error", d)} />
                            {d.recoveredAttempts ? (
                              <span className="mt-0.5 block whitespace-nowrap text-[10px] text-slate-500" title={dt("محاولات فاشلة لهذا المتبرع خلال 24 ساعة قبل هذا التبرع؛ تبقى في ملفه ولا تُحسب ضمن التبرعات الفاشلة.")}>
                                {d.recoveredAttempts === 1 ? dt("بعد محاولة فاشلة") : dt("بعد {0} محاولات فاشلة", [d.recoveredAttempts])}
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2.5 px-3">
                            <DonationGatewayBadge donation={d} onOpen={() => openDonationDetails("payment", d)} />
                          </td>
                          <td className="py-2.5 px-3 align-middle max-w-[130px]">
                            <DonationTableCountryColumn countryCode={d.donorCountryCode} />
                          </td>
                          <td className="px-3 py-2.5 text-center font-medium" dir="ltr">{d.locale?.toUpperCase() || "—"}</td>
                          <td className="py-2.5 px-3 font-medium text-slate-800" dir={dashDir()}>
                            {(d.teamSupport ?? 0) > 0 ? (
                              <span dir="ltr">
                                {formatMoney(d.teamSupport ?? 0, d.currency, (d.totalAmount && (d.amountUSD != null)) ? ((d.teamSupport ?? 0) / d.totalAmount) * d.amountUSD : undefined)}
                              </span>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={cn(
                                "inline-block w-max px-1.5 py-px rounded-full text-[11px]",
                                d.type === "MONTHLY"
                                  ? "bg-brand/10 text-brand"
                                  : "bg-gray-100 text-gray-600"
                              )}
                              title={
                                d.ramadan ? dt("سحب يوم من جدولة رمضان") : d.type === "MONTHLY"
                                  ? d.isRecurringCharge
                                    ? dt("خصم تلقائي متكرر  تم دون أي إجراء من المتبرع")
                                    : dt("أول دفعة عند إنشاء الاشتراك")
                                  : undefined
                              }
                            >
                              {d.ramadan ? donationCadenceLabel(d) : d.type === "MONTHLY"
                                ? `${donationCadenceLabel(d)} · ${d.isRecurringCharge
                                  ? d.testCycle ? dt("دورة اختبار #{0}", [d.testCycle]) : dt("تجديد تلقائي{0}", [d.renewalNumber ? ` #${d.renewalNumber}` : ""])
                                  : dt("أول دفعة")}`
                                : donationCadenceLabel(d)}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 align-middle">
                            <div className="flex flex-col items-start gap-1">
                            {d.referral ? (
                              <Link
                                href={`/dashboard/referrals/${d.referral.id}`}
                                className="text-xs font-medium text-brand hover:text-brand hover:underline"
                              >
                                {d.referral.code}
                              </Link>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => openDonationDetails("attribution", d)}
                              className="inline-flex max-w-full text-start rounded-md hover:opacity-80 transition-opacity cursor-pointer bg-transparent border-0 p-0"
                              title={dt("عرض تفاصيل الإسناد الإعلاني")}
                            >
                              <DonationSourceBadge
                                attribution={d.attribution}
                                conversionEventsSentAt={d.conversionEventsSentAt}
                                conversionFailedEventsSentAt={d.conversionFailedEventsSentAt}
                                status={d.status}
                              />
                            </button>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 max-w-[110px]">
                            {d.campaigns?.length > 0 ? (
                              (() => {
                                const first = d.campaigns[0];
                                const more = d.campaigns.length - 1;
                                const fullList = d.campaigns.map((c) => c.title).join(", ");
                                return (
                                  <div className="flex items-center gap-1 max-w-[110px]">
                                    <Link
                                      href={`/${locale}/campaign/${first.id}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title={fullList}
                                      className="truncate text-slate-700 hover:text-brand hover:underline"
                                    >
                                      {first.title}
                                    </Link>
                                    {more > 0 && (
                                      <span className="shrink-0 text-[10px] text-slate-400" title={fullList}>
                                        +{more}
                                      </span>
                                    )}
                                  </div>
                                );
                              })()
                            ) : d.categories?.length > 0 ? (
                              (() => {
                                const first = d.categories[0];
                                const more = d.categories.length - 1;
                                const fullList = dt("فئة: {0}", [d.categories.map((c) => c.name).join(", ")]);
                                return (
                                  <div className="flex items-center gap-1 max-w-[110px]">
                                    <Link
                                      href={`/${locale}/category/${first.id}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title={fullList}
                                      className="truncate text-slate-700 hover:text-brand hover:underline"
                                    >
                                      {dtx("فئة: {0}", [first.name])}
                                    </Link>
                                    {more > 0 && (
                                      <span className="shrink-0 text-[10px] text-slate-400" title={fullList}>
                                        +{more}
                                      </span>
                                    )}
                                  </div>
                                );
                              })()
                            ) : d.waqf?.length ? (
                              <span data-waqf-line className="inline-flex max-w-[110px] items-center truncate rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800" title={d.waqf.map((w) => `${w.count} × ${w.unit === "METER" ? dt("متر وقف") : dt("سهم وقف")}`).join(", ")}>
                                {dt("وقف")} · {d.waqf.reduce((n, w) => n + w.count, 0)} {d.waqf.every((w) => w.unit === "METER") ? dt("متر") : d.waqf.every((w) => w.unit === "SHARE") ? dt("سهم") : dt("وحدة")}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                            <div className="flex flex-col leading-tight">
                              <span>
                                {dashboardDonationDisplayDate(d).toLocaleDateString(dashIntl("ar-EG-u-nu-latn"), {
                                  day: "numeric", month: "short", year: "numeric",
                                  timeZone: "Europe/Istanbul",
                                })}
                              </span>
                              <span className="text-[10px] text-slate-400" dir="ltr">
                                {dashboardDonationDisplayDate(d).toLocaleTimeString(dashIntl("ar-EG-u-nu-latn"), {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  hour12: true,
                                  timeZone: "Europe/Istanbul",
                                })}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3"><button type="button" onClick={() => openDonationDetails("overview", d)} aria-label={dt("عرض")} title={dt("عرض التفاصيل")} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"><Eye className="h-4 w-4" /></button></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {hasMoreDonations && (
                <div className="p-4 border-t border-slate-100 text-center">
                  <button
                    type="button"
                    onClick={loadMoreDonations}
                    disabled={donationsLoading}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-medium disabled:opacity-50"
                  >
                    {donationsLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                    {dt("عرض المزيد")}</button>
                </div>
              )}
              {donationsTotal > 0 && (
                <p className="text-xs text-slate-500 px-4 py-2 border-t border-slate-100 text-start">
                  {dtx("عرض {0} من {1} تبرع", [donations.length, donationsTotal])}</p>
              )}
            </CardContent>
          </Card>
        </section>
      </div>
      <DonationDetailsDialog
        open={donationDetails.open}
        onOpenChange={(o) => setDonationDetails((s) => ({ ...s, open: o }))}
        mode={donationDetails.mode}
        donation={donationDetails.donation}
      />
      {donationActions.portals}
      <ExportReportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        endpoint="/api/admin/donations/export"
        title={dt("تصدير تقرير التبرعات")}
        description={dt("اضبط المعايير قبل التصدير. سيشمل التقرير قائمة كاملة بكل العمليات بالإضافة إلى ملخص شامل.")}
        defaults={exportDefaults}
        notes={exportNotes}
        options={{
          categories: exportCategoryOptions,
          campaigns: exportCampaignOptions,
          countries: exportCountryOptions,
          locales: exportLocaleOptions,
        }}
        enabledFields={{
          period: true,
          dateRange: true,
          category: true,
          campaign: true,
          status: true,
          type: true,
          locale: true,
          country: true,
          sort: true,
          limit: true,
        }}
      />
    </div>
  );
}
