"use client";

import { useCallback, useEffect, useMemo, useState, useId } from "react";
import axios from "axios";
import { toast } from "react-hot-toast";
import { Loader2, Save, TestTube2, RefreshCw, ExternalLink, Plus, Trash2 } from "lucide-react";
import { normalizeClarityProjectId, clarityProjectDashboardUrl } from "@/lib/tracking/clarity-config";
import { googleTagManagerId } from "@/lib/tracking/google-script-policy";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import MetaPixelsCard from "./MetaPixelsCard";
import { dashDir, dashIntl, dt } from "@/lib/dashboard/i18n";
import { EXTRA_PIXEL_PLATFORMS, EXTRA_PIXEL_PLATFORM_LABELS, MAX_EXTRA_PIXEL_NAME_LENGTH, isValidPixelId, parseCountryList, parseExtraPixelsInput, type ExtraPixel, type ExtraPixelPlatform, type PixelCountryMode } from "@/lib/tracking/extra-pixels";

type Platform = "meta" | "ga4" | "google_ads" | "tiktok" | "x";
type SecretKey = "facebookAccessToken" | "gaApiSecret" | "tiktokAccessToken" | "xAccessToken";

type Settings = {
  clarityProjectId: string | null;
  clarityEnabled: boolean;
  claritySource?: "saved" | "legacy" | "disabled";
  clarityExternalVerifiedAt?: string | null;
  updatedAt?: string | null;
  googleTagManagerId: string | null;
  googleTagManagerEnabled: boolean;
  id: string | null;
  facebookPixelId: string | null;
  facebookTestEventCode: string | null;
  metaDatasetId: string | null;
  metaDonateEventName: string | null;
  gaMeasurementId: string | null;
  gaPropertyId: string | null;
  gaStreamId: string | null;
  gaDebugMode: boolean;
  googleAdsConversionId: string | null;
  googleAdsConversionLabel: string | null;
  googleAdsCustomerId: string | null;
  googleAdsConversionActionId: string | null;
  googleAdsEnhancedConversionsEnabled: boolean;
  tiktokPixelId: string | null;
  tiktokAdvertiserId: string | null;
  tiktokTestEventCode: string | null;
  tiktokEventsApiEnabled: boolean;
  xPixelId: string | null;
  xConversionEventId: string | null;
  xAdAccountId: string | null;
  xConversionsApiEnabled: boolean;
  extraPixels: ExtraPixel[];
  facebookAccessTokenPresent: boolean;
  gaApiSecretPresent: boolean;
  gaServiceAccountJsonPresent: boolean;
  tiktokAccessTokenPresent: boolean;
  xAccessTokenPresent: boolean;
};

type EventSummary = {
  eventName: string | null;
  eventId: string | null;
  status: string | null;
  channel: string | null;
  updatedAt: string | null;
  error: string | null;
};

type DiagnosticItem = {
  browser: { state: string; label: string; missingFields: string[] };
  server: { state: string; label: string; missingFields: string[] };
  latest: EventSummary | null;
  latestBrowser: EventSummary | null;
  latestServer: EventSummary | null;
};

type Diagnostics = Partial<Record<Platform, DiagnosticItem>>;

const defaults: Settings = {
  clarityProjectId: null,
  clarityEnabled: false,
  googleTagManagerId: null,
  googleTagManagerEnabled: false,
  id: null,
  facebookPixelId: null,
  facebookTestEventCode: null,
  metaDatasetId: null,
  metaDonateEventName: "Donate",
  gaMeasurementId: null,
  gaPropertyId: null,
  gaStreamId: null,
  gaDebugMode: false,
  googleAdsConversionId: null,
  googleAdsConversionLabel: null,
  googleAdsCustomerId: null,
  googleAdsConversionActionId: null,
  googleAdsEnhancedConversionsEnabled: false,
  tiktokPixelId: null,
  tiktokAdvertiserId: null,
  tiktokTestEventCode: null,
  tiktokEventsApiEnabled: false,
  xPixelId: null,
  xConversionEventId: null,
  xAdAccountId: null,
  xConversionsApiEnabled: false,
  extraPixels: [],
  facebookAccessTokenPresent: false,
  gaApiSecretPresent: false,
  gaServiceAccountJsonPresent: false,
  tiktokAccessTokenPresent: false,
  xAccessTokenPresent: false,
};

const presence: Record<SecretKey, keyof Settings> = {
  facebookAccessToken: "facebookAccessTokenPresent",
  gaApiSecret: "gaApiSecretPresent",
  tiktokAccessToken: "tiktokAccessTokenPresent",
  xAccessToken: "xAccessTokenPresent",
};

const eventRows = [
  ["PageView", "PageView", "page_view", "page_view", "PageView", "PageView"],
  ["ViewContent", "ViewContent", "view_item", "-", "ViewContent", "ContentView"],
  ["AddToCart", "AddToCart", "add_to_cart", "-", "AddToCart", "AddToCart"],
  ["InitiateCheckout", "InitiateCheckout", "begin_checkout", "-", "InitiateCheckout", "CheckoutInitiated"],
  ["AddPaymentInfo", "AddPaymentInfo", "add_payment_info", "-", "AddPaymentInfo", "PaymentInfoAdded"],
  ["Donate/Paid", "Donate", "purchase", "conversion", "CompletePayment", "Purchase"],
  ["DonateFailed", "DonateFailed", "payment_failed", "-", "-", "-"],
];

function txt(v: string | null | undefined) { return v ?? ""; }
function fieldList(fields: string[]) { return fields.length ? fields.join(", ") : "—"; }
function shortDate(value?: string | null) { return value ? new Date(value).toLocaleString(dashIntl("ar-EG")) : "—"; }

function Field({ label, value, onChange, placeholder, disabled = false }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; disabled?: boolean }) {
  const id = useId();
  return <div className="space-y-1.5"><Label htmlFor={id} className="text-xs text-slate-600">{label}</Label><Input id={id} disabled={disabled} className="font-mono text-xs" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} /></div>;
}

function Toggle({ label, checked, onChange, disabled = false }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <label className="flex items-center gap-2 rounded-lg border p-2 text-xs"><input type="checkbox" disabled={disabled} checked={checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
}

const PIXEL_ID_HINTS: Record<ExtraPixelPlatform, string> = {
  meta: "1234567890123456",
  tiktok: "C1ABCDEFGHIJ23456789",
  x: "o1abc",
};

function newPixelKey() { return `px${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; }

/** Any number of named browser pixels beside the primary one of each platform. */
function countryNames(codes: string[]): string {
  try {
    const names = new Intl.DisplayNames([dashIntl("ar-EG")], { type: "region" });
    return codes.map((code) => names.of(code) ?? code).join("، ");
  } catch { return codes.join(", "); }
}

/** Pixels that share one country rule sit together under that rule (the saved shape stays one rule per pixel). */
function countryKey(pixel: ExtraPixel) { return pixel.countryMode === "all" ? "all" : `${pixel.countryMode}:${[...pixel.countries].sort().join(",")}`; }

function ExtraPixelsCard({ pixels, onChange, disabled, platforms = EXTRA_PIXEL_PLATFORMS }: { pixels: ExtraPixel[]; onChange: (next: ExtraPixel[]) => void; disabled: boolean; platforms?: readonly ExtraPixelPlatform[] }) {
  // Which group each pixel row belongs to. Fixed per row so editing a group's countries never re-sorts rows mid-typing.
  const [groupOf, setGroupOf] = useState<Record<string, string>>(() => Object.fromEntries(pixels.map((p) => [p.id, countryKey(p)])));
  // The raw text of each group's country box, so a half-typed code ("S") is not rewritten under the cursor.
  const [countryText, setCountryText] = useState<Record<string, string>>(() => Object.fromEntries(pixels.map((p) => [countryKey(p), p.countries.join(", ")])));
  const gidOf = (pixel: ExtraPixel) => groupOf[pixel.id] ?? countryKey(pixel);
  const groups: { gid: string; rows: ExtraPixel[] }[] = [];
  for (const pixel of pixels) {
    const gid = gidOf(pixel);
    const found = groups.find((g) => g.gid === gid);
    if (found) found.rows.push(pixel); else groups.push({ gid, rows: [pixel] });
  }
  const update = (key: string, patch: Partial<ExtraPixel>) => onChange(pixels.map((p) => (p.id === key ? { ...p, ...patch } : p)));
  const updateGroup = (gid: string, patch: Partial<ExtraPixel>) => onChange(pixels.map((p) => (gidOf(p) === gid ? { ...p, ...patch } : p)));
  const textFor = (group: { gid: string; rows: ExtraPixel[] }) => countryText[group.gid] ?? group.rows[0]!.countries.join(", ");
  const groupError = (group: { gid: string; rows: ExtraPixel[] }): string | null => {
    if (group.rows[0]!.countryMode === "all") return null;
    const { codes, invalid } = parseCountryList(textFor(group));
    if (invalid.length) return `${dt("رموز دول غير صحيحة")}: ${invalid.join(", ")}`;
    if (!codes.length) return dt("أدخل رمزًا واحدًا على الأقل للدول (مثل SA, AE)");
    return null;
  };
  const rowError = (pixel: ExtraPixel, index: number): string | null => {
    const id = pixel.pixelId.trim();
    if (!pixel.name.trim()) return dt("اكتب اسمًا للبكسل حتى تعرفه لاحقًا");
    if (!id) return dt("أدخل معرّف البكسل");
    if (!isValidPixelId(pixel.platform, id)) return dt("صيغة المعرّف غير صحيحة لهذه المنصة");
    if (pixels.some((other, i) => i !== index && other.platform === pixel.platform && other.pixelId.trim().toLowerCase() === id.toLowerCase())) return dt("هذا البكسل مضاف مرتين");
    return null;
  };
  const addPixel = (gid: string, template?: ExtraPixel) => {
    const id = newPixelKey();
    setGroupOf((m) => ({ ...m, [id]: gid }));
    onChange([...pixels, { id, platform: platforms[0]!, pixelId: "", name: "", enabled: true, countryMode: template?.countryMode ?? "all", countries: template ? [...template.countries] : [] }]);
  };
  const addGroup = () => {
    const gid = `g${newPixelKey()}`;
    setCountryText((t) => ({ ...t, [gid]: "" }));
    const id = newPixelKey();
    setGroupOf((m) => ({ ...m, [id]: gid }));
    onChange([...pixels, { id, platform: platforms[0]!, pixelId: "", name: "", enabled: true, countryMode: "only", countries: [] }]);
  };
  const active = pixels.filter((p) => p.enabled).length;
  return <Card role="region" aria-label={dt("بكسلات إضافية")}>
    <CardHeader>
      <CardTitle>{dt("بكسلات إضافية (عدد غير محدود)")}</CardTitle>
      <CardDescription>{dt("اختر الدولة (أو مجموعة دول) أولًا، ثم أضف تحتها أي عدد من بكسلات Meta وTikTok وX، وسمِّ كل بكسل لتعرف لأي حملة أو حساب يتبع. تُطبَّق الدولة على كل بكسلات المجموعة بحسب دولة الزائر التقريبية من عنوانه. تعمل في متصفح الزائر وتستقبل نفس أحداث الموقع. الإرسال من الخادم (Conversions API) يبقى للبكسل الأساسي فقط لأنه الوحيد الذي له مفتاح.")}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      {pixels.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-center text-xs text-slate-500">{dt("لا توجد بكسلات إضافية بعد.")}</p> : null}
      {groups.map((group) => {
        const first = group.rows[0]!;
        const gError = groupError(group);
        const codes = parseCountryList(textFor(group)).codes;
        return <section key={group.gid} className="space-y-3 rounded-xl border bg-slate-50/50 p-3" aria-label={dt("مجموعة دولة")}>
          <div className="grid gap-3 md:grid-cols-[0.9fr_2fr] md:items-end">
            <div className="space-y-1.5"><Label className="text-xs text-slate-600">{dt("الدول")}</Label><select disabled={disabled} className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs" value={first.countryMode} onChange={(e) => updateGroup(group.gid, { countryMode: e.target.value as PixelCountryMode })}><option value="all">{dt("كل الدول")}</option><option value="only">{dt("هذه الدول فقط")}</option><option value="except">{dt("كل الدول ما عدا")}</option></select></div>
            {first.countryMode !== "all" ? <div className="space-y-1.5"><Field disabled={disabled} label={dt("رموز الدول (ISO من حرفين، مفصولة بفاصلة)")} placeholder="SA, AE, KW, QA" value={textFor(group)} onChange={(v) => { setCountryText((t) => ({ ...t, [group.gid]: v })); updateGroup(group.gid, { countries: parseCountryList(v).codes }); }} />{codes.length ? <p className="text-[11px] text-slate-500">{countryNames(codes)}</p> : null}</div> : <p className="text-[11px] text-slate-500">{dt("يعمل لكل الزوار بغض النظر عن دولتهم.")}</p>}
          </div>
          {gError ? <p role="alert" className="text-xs text-rose-600">{gError}</p> : null}
          <div className="space-y-2">
            {group.rows.map((pixel) => {
              const error = rowError(pixel, pixels.indexOf(pixel));
              return <div key={pixel.id} className="space-y-1 rounded-lg border bg-white p-3">
                <div className="grid gap-3 md:grid-cols-[1.3fr_0.9fr_1.2fr_auto_auto] md:items-end">
                  <Field disabled={disabled} label={dt("اسم البكسل")} placeholder={dt("مثال: حملة رمضان - الخليج")} value={pixel.name} onChange={(v) => update(pixel.id, { name: v.slice(0, MAX_EXTRA_PIXEL_NAME_LENGTH) })} />
                  <div className="space-y-1.5"><Label className="text-xs text-slate-600">{dt("المنصة")}</Label><select disabled={disabled} className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs" value={pixel.platform} onChange={(e) => update(pixel.id, { platform: e.target.value as ExtraPixelPlatform })}>{platforms.map((platform) => <option key={platform} value={platform}>{EXTRA_PIXEL_PLATFORM_LABELS[platform]}</option>)}</select></div>
                  <Field disabled={disabled} label="Pixel ID" placeholder={PIXEL_ID_HINTS[pixel.platform]} value={pixel.pixelId} onChange={(v) => update(pixel.id, { pixelId: v.trim() })} />
                  <Toggle disabled={disabled} label={dt("مفعّل")} checked={pixel.enabled} onChange={(v) => update(pixel.id, { enabled: v })} />
                  <Button type="button" variant="outline" size="icon" disabled={disabled} aria-label={dt("حذف البكسل")} onClick={() => onChange(pixels.filter((p) => p.id !== pixel.id))}><Trash2 className="h-4 w-4 text-rose-600" /></Button>
                </div>
                {error ? <p role="alert" className="text-xs text-rose-600">{error}</p> : null}
              </div>;
            })}
          </div>
          <Button type="button" variant="outline" size="sm" disabled={disabled} className="gap-2" onClick={() => addPixel(group.gid, first)}><Plus className="h-4 w-4" />{dt("إضافة بكسل لهذه الدولة")}</Button>
        </section>;
      })}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="outline" disabled={disabled} className="gap-2" onClick={addGroup}><Plus className="h-4 w-4" />{dt("إضافة دولة")}</Button>
        <span className="text-xs text-slate-500">{dt("المفعّل")}: {active} / {pixels.length}</span>
      </div>
    </CardContent>
  </Card>;
}

function Status({ label, status }: { label: string; status: string }) {
  const cls = status === "مُعدّ" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : status === "غير مفعّل" ? "border-slate-200 bg-slate-50 text-slate-600" : "border-amber-200 bg-amber-50 text-amber-700";
  return <Card><CardContent className="p-4"><p className="mb-2 text-xs text-slate-500">{label}</p><span className={`rounded-full border px-2 py-1 text-xs ${cls}`}>{dt(status)}</span></CardContent></Card>;
}

function DiagnosticBadge({ state, label }: { state: string; label: string }) {
  const cls = state === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : state === "not_required" || state === "disabled" ? "border-slate-200 bg-slate-50 text-slate-600" : "border-amber-200 bg-amber-50 text-amber-700";
  return <span className={`rounded-full border px-2 py-0.5 ${cls}`}>{dt(label)}</span>;
}

export default function TrackingSettingsManager({ canManage, canTest, section = "general" }: { canManage: boolean; canTest: boolean; section?: "general" | "meta" }) {
  const [settings, setSettings] = useState<Settings>(defaults);
  const [savedSettings, setSavedSettings] = useState<Settings | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostics>({});
  const [secrets, setSecrets] = useState<Record<SecretKey, string>>({ facebookAccessToken: "", gaApiSecret: "", tiktokAccessToken: "", xAccessToken: "" });
  const [clearSecrets, setClearSecrets] = useState<Record<SecretKey, boolean>>({ facebookAccessToken: false, gaApiSecret: false, tiktokAccessToken: false, xAccessToken: false });
  const [ga4ReportServiceAccountJson, setGa4ReportServiceAccountJson] = useState("");
  const [clearGa4ReportServiceAccount, setClearGa4ReportServiceAccount] = useState(false);
  const [savingGa4ReportServiceAccount, setSavingGa4ReportServiceAccount] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<Platform | null>(null);
  const [refreshingDiagnostics, setRefreshingDiagnostics] = useState(false);
  const [lastTest, setLastTest] = useState<Partial<Record<Platform, string>>>({});
  const [runtimeCheck, setRuntimeCheck] = useState<{ matched: boolean; when: string } | null>(null);
  const [checkingRuntime, setCheckingRuntime] = useState(false);

  const unsaved = savedSettings !== null && (
    JSON.stringify(settings) !== JSON.stringify(savedSettings) ||
    Object.values(secrets).some(value => value.trim()) || Object.values(clearSecrets).some(Boolean)
  );

  const status = useMemo(() => {
    const stored = savedSettings ?? defaults;
    return ({
    meta: !stored.facebookPixelId && !stored.facebookAccessTokenPresent ? "غير مفعّل" : stored.facebookPixelId && stored.facebookAccessTokenPresent ? "مُعدّ" : "إعدادات ناقصة",
    ga4: !stored.gaMeasurementId && !stored.gaApiSecretPresent ? "غير مفعّل" : stored.gaMeasurementId && stored.gaApiSecretPresent ? "مُعدّ" : "إعدادات ناقصة",
    google_ads: !stored.googleAdsConversionId && !stored.googleAdsConversionLabel ? "غير مفعّل" : stored.googleAdsConversionId && stored.googleAdsConversionLabel ? "مُعدّ" : "إعدادات ناقصة",
    tiktok: !stored.tiktokPixelId && !stored.tiktokAccessTokenPresent ? "غير مفعّل" : stored.tiktokPixelId && stored.tiktokAccessTokenPresent ? "مُعدّ" : "إعدادات ناقصة",
    x: !stored.xPixelId && !stored.xConversionEventId && !stored.xAccessTokenPresent ? "غير مفعّل" : (stored.xPixelId || stored.xConversionEventId) && stored.xAccessTokenPresent && stored.xAdAccountId ? "مُعدّ" : "إعدادات ناقصة",
  });
  }, [savedSettings]);

  const loadDiagnostics = useCallback(async () => {
    setRefreshingDiagnostics(true);
    try {
      const res = await axios.get<{ ok: boolean; diagnostics: Diagnostics }>("/api/admin/tracking/diagnostics");
      if (res.data.ok) setDiagnostics(res.data.diagnostics ?? {});
    } catch { toast.error(dt("فشل تحميل تشخيص التتبع")); }
    finally { setRefreshingDiagnostics(false); }
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await axios.get<Partial<Settings>>("/api/admin/tracking");
      const stored = { ...defaults, ...res.data, metaDonateEventName: res.data.metaDonateEventName ?? "Donate" };
      setSettings(stored);
      setSavedSettings(stored);
      await loadDiagnostics();
    } catch { toast.error(dt("فشل تحميل إعدادات التتبع")); }
    finally { setLoading(false); }
  }, [loadDiagnostics]);

  useEffect(() => { void load(); }, [load]);

  const metaPixels = settings.extraPixels.filter((p) => p.platform === "meta");
  const otherPixels = settings.extraPixels.filter((p) => p.platform !== "meta");
  /** Swap: the chosen additional pixel becomes the main one; the old main stays as an additional pixel for all countries. */
  function promoteMetaPixel(pixel: ExtraPixel) {
    const oldMain = (settings.facebookPixelId ?? "").trim();
    const rest = settings.extraPixels.filter((p) => p.id !== pixel.id);
    const demoted: ExtraPixel[] = oldMain ? [{ id: `px${Date.now().toString(36)}`, platform: "meta", pixelId: oldMain, name: dt("البكسل الرئيسي السابق"), enabled: true, countryMode: "all", countries: [] }] : [];
    setSettings((cur) => ({ ...cur, facebookPixelId: pixel.pixelId.trim(), extraPixels: [...rest, ...demoted] }));
  }

  function set<K extends keyof Settings>(key: K, value: Settings[K]) { setSettings((s) => ({ ...s, [key]: value })); }

  function secretField(key: SecretKey, label: string) {
    const isPresent = Boolean(settings[presence[key]]);
    return <div className="space-y-1.5"><Label className="text-xs text-slate-600">{label}</Label><Input type="password" disabled={!canManage || saving} className="font-mono text-xs" value={secrets[key]} placeholder={isPresent ? dt("محفوظ  اتركه فارغًا للإبقاء عليه") : dt("أدخل السر")} onChange={(e) => setSecrets((s) => ({ ...s, [key]: e.target.value }))} />{isPresent ? <label className="flex items-center gap-2 text-[11px] text-rose-600"><input type="checkbox" disabled={!canManage || saving} checked={clearSecrets[key]} onChange={(e) => setClearSecrets((s) => ({ ...s, [key]: e.target.checked }))} />{dt("مسح السر المحفوظ")}</label> : null}</div>;
  }

  async function save() {
    if (settings.clarityProjectId && !normalizeClarityProjectId(settings.clarityProjectId)) {
      toast.error(dt("معرّف Clarity غير صالح؛ يُسمح فقط بحروف وأرقام إنجليزية بطول 6 إلى 32."));
      return;
    }
    if (settings.clarityEnabled && !normalizeClarityProjectId(settings.clarityProjectId)) {
      toast.error(dt("أدخل معرّف مشروع Clarity صحيحًا قبل التفعيل."));
      return;
    }
    if (settings.googleTagManagerId && !googleTagManagerId(settings.googleTagManagerId)) {
      toast.error(dt("معرّف حاوية GTM غير صالح."));
      return;
    }
    if (settings.googleTagManagerEnabled && !googleTagManagerId(settings.googleTagManagerId)) {
      toast.error(dt("أدخل معرّف حاوية GTM قبل التفعيل."));
      return;
    }
    const extra = parseExtraPixelsInput(settings.extraPixels.map((p) => ({ ...p, name: p.name.trim(), pixelId: p.pixelId.trim() })));
    if (!extra.ok) {
      toast.error(extra.error === "EXTRA_PIXEL_NAME_REQUIRED" ? dt("اكتب اسمًا لكل بكسل إضافي.")
        : extra.error === "DUPLICATE_EXTRA_PIXEL" ? dt("يوجد بكسل إضافي مكرر.")
        : extra.error === "INVALID_COUNTRIES" ? dt("راجع رموز الدول في البكسلات الإضافية.")
        : extra.error === "TOO_MANY_EXTRA_PIXELS" ? dt("عدد البكسلات الإضافية أكبر من المسموح.")
        : dt("راجع البكسلات الإضافية: معرّف أو منصة غير صحيحة."));
      return;
    }
    // Pixel/tag ids and API tokens drive live conversion tracking for every donation.
    if (!window.confirm(dt("سيؤثر هذا الحفظ على تتبع التحويلات الفعلي لكل التبرعات الجديدة (معرّفات البكسل والمفاتيح). هل تريد المتابعة؟"))) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = { ...settings, extraPixels: extra.pixels };
      delete payload.claritySource;
      delete payload.clarityExternalVerifiedAt;
      delete payload.updatedAt;
      delete payload.id;
      (Object.keys(secrets) as SecretKey[]).forEach((k) => { if (secrets[k].trim()) payload[k] = secrets[k].trim(); });
      payload.clearFacebookAccessToken = clearSecrets.facebookAccessToken;
      payload.clearGaApiSecret = clearSecrets.gaApiSecret;
      payload.clearTiktokAccessToken = clearSecrets.tiktokAccessToken;
      payload.clearXAccessToken = clearSecrets.xAccessToken;
      const res = await axios.put<Partial<Settings>>("/api/admin/tracking", payload);
      const stored = { ...defaults, ...res.data, metaDonateEventName: res.data.metaDonateEventName ?? "Donate" };
      setSettings(stored);
      setSavedSettings(stored);
      setRuntimeCheck(null);
      setSecrets({ facebookAccessToken: "", gaApiSecret: "", tiktokAccessToken: "", xAccessToken: "" });
      setClearSecrets({ facebookAccessToken: false, gaApiSecret: false, tiktokAccessToken: false, xAccessToken: false });
      await loadDiagnostics();
      toast.success(dt("تم حفظ إعدادات التتبع بنجاح"));
    } catch (error) {
      const code = axios.isAxiosError(error) ? error.response?.data?.error : null;
      toast.error(["INVALID_EXTRA_PIXELS", "INVALID_EXTRA_PIXEL", "EXTRA_PIXEL_NAME_REQUIRED", "DUPLICATE_EXTRA_PIXEL", "TOO_MANY_EXTRA_PIXELS", "INVALID_COUNTRIES"].includes(code)
        ? dt("تعذر حفظ البكسلات الإضافية. راجع الأسماء والمعرّفات.")
        : ["INVALID_GTM_CONTAINER_ID", "GTM_CONTAINER_ID_REQUIRED", "INVALID_GTM_SETTING"].includes(code)
        ? dt("أدخل معرّف حاوية صحيحًا بصيغة GTM-XXXX قبل تفعيلها.")
        : dt("فشل حفظ الإعدادات"));
    }
    finally { setSaving(false); }
  }

  async function verifySavedRuntimeConfig() {
    if (!savedSettings || unsaved) {
      toast.error(dt("احفظ التعديلات أولًا قبل فحص إعدادات الموقع العامة."));
      return;
    }
    setCheckingRuntime(true);
    try {
      const response = await axios.get<{ clarityProjectId?: string | null; clarityEnabled?: boolean; googleTagManagerId?: string | null; googleTagManagerEnabled?: boolean }>("/api/tracking/config", { headers: { "Cache-Control": "no-cache" } });
      const loaded = response.data;
      const matched = loaded.clarityProjectId === savedSettings.clarityProjectId &&
        loaded.clarityEnabled === savedSettings.clarityEnabled &&
        loaded.googleTagManagerId === (savedSettings.googleTagManagerEnabled ? googleTagManagerId(savedSettings.googleTagManagerId) : null) &&
        loaded.googleTagManagerEnabled === savedSettings.googleTagManagerEnabled;
      setRuntimeCheck({ matched, when: new Date().toISOString() });
      if (matched) toast.success(dt("تطابق الإعداد المحفوظ مع إعداد التشغيل العام؛ استقبال التسجيلات يحتاج تحققًا خارجيًا."));
      else toast.error(dt("إعداد التشغيل العام لا يطابق القيم المحفوظة. راجع التخزين والتخزين المؤقت."));
    } catch {
      setRuntimeCheck(null);
      toast.error(dt("تعذر قراءة إعداد التتبع العام."));
    } finally {
      setCheckingRuntime(false);
    }
  }

  async function saveGa4ReportServiceAccount() {
    if (!ga4ReportServiceAccountJson.trim() && !clearGa4ReportServiceAccount) {
      toast.error(dt("أدخل ملف حساب الخدمة أو اختر إزالة المفتاح المحفوظ"));
      return;
    }
    setSavingGa4ReportServiceAccount(true);
    try {
      const response = await axios.put<Partial<Settings>>("/api/admin/tracking", {
        gaPropertyId: settings.gaPropertyId,
        ...(ga4ReportServiceAccountJson.trim() ? { gaServiceAccountJson: ga4ReportServiceAccountJson.trim() } : {}),
        ...(clearGa4ReportServiceAccount ? { clearGaServiceAccountJson: true } : {}),
      });
      const expectedCredentialState = !clearGa4ReportServiceAccount;
      if (response.data.gaServiceAccountJsonPresent !== expectedCredentialState) {
        throw new Error("GA4 reporting credential state was not updated");
      }
      setSettings((current) => ({
        ...current,
        gaPropertyId: response.data.gaPropertyId ?? current.gaPropertyId,
        gaServiceAccountJsonPresent: response.data.gaServiceAccountJsonPresent === true,
      }));
      setSavedSettings((current) => current ? ({
        ...current,
        gaPropertyId: response.data.gaPropertyId ?? current.gaPropertyId,
        gaServiceAccountJsonPresent: response.data.gaServiceAccountJsonPresent === true,
      }) : current);
      setGa4ReportServiceAccountJson("");
      setClearGa4ReportServiceAccount(false);
      toast.success(dt("تم حفظ مفتاح قراءة تقارير GA4 بشكل آمن"));
    } catch (error) {
      const code = axios.isAxiosError(error) && typeof error.response?.data?.error === "string"
        ? error.response.data.error
        : "GA4_REPORT_CREDENTIAL_SAVE_FAILED";
      const message = code === "ENCRYPTION_KEY_NOT_CONFIGURED"
        ? dt("يلزم ضبط INTEGRATION_SETTINGS_ENCRYPTION_KEY على الخادم لحفظ مفتاح القراءة بأمان.")
        : code === "INVALID_SERVICE_ACCOUNT_JSON"
          ? dt("ملف حساب الخدمة غير صالح. الصق JSON الأصلي لحساب خدمة Google.")
          : dt("تعذر حفظ مفتاح تقارير GA4. تحقق من الإعدادات ثم أعد المحاولة.");
      toast.error(message);
    } finally {
      setSavingGa4ReportServiceAccount(false);
    }
  }

  async function test(platform: Platform) {
    if (unsaved || saving || !savedSettings) {
      toast.error(dt("تعديلات غير محفوظة"));
      return;
    }
    setTesting(platform);
    try {
      const res = await axios.post<{ message: string; status: string }>("/api/admin/tracking/test", { platform });
      const message = dt(res.data.message);
      setLastTest((s) => ({ ...s, [platform]: `${message}  ${new Date().toLocaleString(dashIntl("ar-EG"))}` }));
      if (res.data.status === "success" || res.data.status === "ready") toast.success(message);
      else toast(message);
      await loadDiagnostics();
    } catch (e) {
      const message = axios.isAxiosError(e) && typeof e.response?.data?.message === "string" ? e.response.data.message : dt("فشل اختبار التتبع");
      setLastTest((s) => ({ ...s, [platform]: message }));
      toast.error(message);
    } finally { setTesting(null); }
  }

  function TestBox({ platform }: { platform: Platform }) {
    const d = diagnostics[platform];
    const latest = d?.latest;
    return <div className="rounded-lg border bg-slate-50 p-3 text-xs text-slate-600">
      <div className="grid gap-2 md:grid-cols-2">
        <span>Browser Pixel status: {d ? <DiagnosticBadge state={d.browser.state} label={d.browser.label} /> : "—"}</span>
        <span>Server API status: {d ? <DiagnosticBadge state={d.server.state} label={d.server.label} /> : "—"}</span>
        <span>Browser missing: {d ? fieldList(d.browser.missingFields) : "—"}</span>
        <span>Server missing: {d ? fieldList(d.server.missingFields) : "—"}</span>
        <span>Last conversion: {latest?.eventName ?? "—"} {latest?.status ? `(${latest.status})` : ""}</span>
        <span>Last sent/update: {shortDate(latest?.updatedAt)}</span>
        <span className="md:col-span-2">Last error: {latest?.error ?? "—"}</span>
      </div>
      <div className="mt-2 border-t pt-2">{dt("آخر اختبار: ")}{lastTest[platform] ?? dt("لم يتم اختباره")}</div>
    </div>;
  }

  if (loading) return <div className="flex min-h-[200px] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>;

  return <div className="space-y-6" dir={dashDir()}>
<div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-xl sm:text-2xl font-bold tracking-tight">{dt("إعدادات البكسلات والتتبع")}</h1><p className="mt-1 text-muted-foreground">{dt("إدارة معرفات البكسل وواجهات التحويل من الخادم، واختبار جاهزية التتبع لكل منصة.")}</p></div><Button variant="outline" onClick={loadDiagnostics} disabled={refreshingDiagnostics} className="gap-2">{refreshingDiagnostics ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}{dt("تحديث التشخيص")}</Button></div>
    {unsaved ? <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><span>{dt("تعديلات غير محفوظة")}</span>{canManage ? <Button type="button" variant="outline" onClick={save} disabled={saving}>{dt("حفظ الإعدادات")}</Button> : null}</div> : null}
    <div className="grid gap-3 md:grid-cols-5"><Status label="Meta" status={status.meta} /><Status label="GA4" status={status.ga4} /><Status label="Google Ads" status={status.google_ads} /><Status label="TikTok" status={status.tiktok} /><Status label="X" status={status.x} /></div>

    {section === "meta" ? <>
    <PlatformCard canTest={canTest} blocked={unsaved || saving || !savedSettings || testing !== null} title={dt("فيسبوك / Meta — البكسل الرئيسي")} desc={dt("البكسل الرئيسي + Conversion API واحد يغذّي كل بكسلات Meta (الرئيسي والإضافية). استخدم توكن System User له صلاحية على كل البكسلات.")} platform="meta" testing={testing} test={test}><Field disabled={!canManage || saving} label={dt("Pixel ID (الرئيسي)")} value={txt(settings.facebookPixelId)} onChange={(v) => set("facebookPixelId", v || null)} /><Field disabled={!canManage || saving} label={dt("Dataset ID اختياري")} value={txt(settings.metaDatasetId)} onChange={(v) => set("metaDatasetId", v || null)} />{secretField("facebookAccessToken", "Conversion API Access Token")}<Field disabled={!canManage || saving} label="Test Event Code" value={txt(settings.facebookTestEventCode)} onChange={(v) => set("facebookTestEventCode", v || null)} /><Field disabled={!canManage || saving} label="Donate Event Name" value={txt(settings.metaDonateEventName)} onChange={(v) => set("metaDonateEventName", v || "Donate")} /><TestBox platform="meta" /></PlatformCard>
    <MetaPixelsCard mainPixelId={settings.facebookPixelId} pixels={metaPixels} disabled={!canManage || saving} onChange={(next) => set("extraPixels", [...otherPixels, ...next])} onPromote={promoteMetaPixel} />
    </> : null}
    {section === "general" ? <>
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader><CardTitle>Microsoft Clarity</CardTitle><CardDescription>{dt("إدارة مشروع تسجيل الجلسات من الإعدادات المحفوظة دون إعادة البناء. لا يُحمّل المسجل في لوحة التحكم أو الصفحات الخاصة، ويُحترم منع التتبع.")}</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          <Field disabled={!canManage || saving} label="Project ID" placeholder="u60r8zhrzh" value={txt(settings.clarityProjectId)} onChange={v => set("clarityProjectId", v)} />
          <Toggle disabled={!canManage || saving} label={dt("تفعيل Microsoft Clarity على صفحات الموقع العامة")} checked={settings.clarityEnabled} onChange={v => set("clarityEnabled", v)} />
          <p role="status" className="text-xs text-slate-600">{settings.clarityEnabled && normalizeClarityProjectId(settings.clarityProjectId) ? dt("مُهيّأ — وليس تحققًا من وصول تسجيلات") : dt("غير مفعّل أو المعرّف غير صالح")}</p>
          {settings.claritySource === "legacy" ? <p className="text-xs text-amber-700">{dt("المعرّف الحالي موروث من إعداد الموقع القديم؛ الحفظ ينقله إلى الإعدادات الدائمة.")}</p> : null}
          <p className="text-xs text-slate-500">{dt("آخر حفظ لإعدادات التتبع")}: {shortDate(settings.updatedAt)}</p>
          <p className="text-xs text-slate-500">{dt("التحقق الخارجي من استقبال الجلسات")}: {settings.clarityExternalVerifiedAt ? shortDate(settings.clarityExternalVerifiedAt) : dt("غير متحقق؛ راجع المشروع داخل Microsoft Clarity")}</p>
          {clarityProjectDashboardUrl(settings.clarityProjectId) ? <a className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 underline" href={clarityProjectDashboardUrl(settings.clarityProjectId)!} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-3.5 w-3.5" />{dt("فتح مشروع Clarity")}</a> : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Google Tag Manager</CardTitle><CardDescription>{dt("يستخدم نفس إعدادات GTM الحالية. عند تفعيله تصبح الحاوية مالكة وسوم Google ولا يثبت الموقع gtag.js مباشرةً معها. لا تضف Purchase مكررًا داخل الحاوية.")}</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          <Field disabled={!canManage || saving} label={dt("معرّف حاوية GTM")} placeholder="GTM-XXXXXXX" value={txt(settings.googleTagManagerId)} onChange={v => set("googleTagManagerId", v)} />
          <Toggle disabled={!canManage || saving} label={dt("تفعيل حاوية Google Tag Manager")} checked={settings.googleTagManagerEnabled} onChange={v => set("googleTagManagerEnabled", v)} />
          <p role="status" className="text-xs text-slate-600">{settings.googleTagManagerEnabled && googleTagManagerId(settings.googleTagManagerId) ? dt("مُهيّأ — يلزم فحص الوسوم في المعاينة لتجنب تكرار GA4 وGoogle Ads") : dt("الحاوية غير مفعّلة")}</p>
          <p className="text-xs text-amber-700">{dt("تفعيل GTM لا يثبت وصول أحداث Purchase ولا يغيّر تأكيد الدفع من الخادم. راجع Tag Assistant قبل الاعتماد.")}</p>
          <a href="https://tagmanager.google.com/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 underline"><ExternalLink className="h-3.5 w-3.5" />Google Tag Manager</a>
        </CardContent>
      </Card>
    </div>
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-slate-50 p-3 text-xs">
      <Button type="button" variant="outline" onClick={verifySavedRuntimeConfig} disabled={checkingRuntime || saving || Boolean(unsaved)}>{checkingRuntime ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <RefreshCw className="me-1 h-4 w-4" />}{dt("مطابقة الإعداد العام المحفوظ")}</Button>
      <span role="status" className="text-slate-600">{runtimeCheck ? runtimeCheck.matched ? dt("الإعداد العام مطابق، ولم يُثبت استقبال أحداث خارجية") : dt("عدم تطابق الإعداد العام") : dt("لم يُفحص الإعداد العام بعد")}{runtimeCheck ? ` — ${shortDate(runtimeCheck.when)}` : ""}</span>
    </div>
    <PlatformCard canTest={canTest} blocked={unsaved || saving || !savedSettings || testing !== null} title="Google Analytics 4" desc="Measurement Protocol + Data API reports" platform="ga4" testing={testing} test={test}><Field disabled={!canManage || saving} label="Measurement ID" value={txt(settings.gaMeasurementId)} onChange={(v) => set("gaMeasurementId", v || null)} />{secretField("gaApiSecret", "Measurement Protocol API Secret")}<Field disabled={!canManage || saving} label={dt("Property ID (يُستخدم للتقارير أيضًا)")} value={txt(settings.gaPropertyId)} onChange={(v) => set("gaPropertyId", v || null)} /><Field disabled={!canManage || saving} label={dt("Stream ID اختياري")} value={txt(settings.gaStreamId)} onChange={(v) => set("gaStreamId", v || null)} /><Toggle disabled={!canManage || saving} label="Debug Mode" checked={settings.gaDebugMode} onChange={(v) => set("gaDebugMode", v)} />
      <div className="space-y-3 rounded-lg border border-blue-100 bg-blue-50/50 p-3 md:col-span-2">
        <div><p className="text-sm font-semibold text-slate-800">{dt("صلاحية قراءة تقارير GA4")}</p><p className="mt-1 text-xs leading-5 text-slate-600">{dt("تستخدم التقارير Property ID الموجود أعلاه. أضف حساب خدمة بصلاحية Viewer؛ هذا المفتاح للقراءة فقط ومنفصل عن API Secret المستخدم لإرسال الأحداث.")}</p></div>
        <label htmlFor="ga4-report-service-account" className="text-xs font-medium text-slate-600">{dt("ملف حساب خدمة Google بصيغة JSON")}</label>
        <textarea id="ga4-report-service-account" dir="ltr" autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={!canManage || saving} value={ga4ReportServiceAccountJson} onChange={(event) => { setGa4ReportServiceAccountJson(event.target.value); if (event.target.value.trim()) setClearGa4ReportServiceAccount(false); }} rows={4} placeholder={settings.gaServiceAccountJsonPresent ? dt("مفتاح القراءة محفوظ ومشفّر؛ الصق مفتاحًا جديدًا لاستبداله") : "{ \"type\": \"service_account\", ... }"} className="w-full resize-y rounded-md border border-slate-200 bg-white px-3 py-2 text-start font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:bg-slate-100" />
        {settings.gaServiceAccountJsonPresent ? <label className="flex items-center gap-2 text-xs text-rose-700"><input type="checkbox" disabled={!canManage || saving} checked={clearGa4ReportServiceAccount} onChange={(event) => setClearGa4ReportServiceAccount(event.target.checked)} />{dt("إزالة مفتاح قراءة التقارير المحفوظ")}</label> : null}
        <div className="flex flex-wrap items-center gap-3"><Button type="button" variant="outline" disabled={!canManage || savingGa4ReportServiceAccount} onClick={saveGa4ReportServiceAccount} className="gap-2">{savingGa4ReportServiceAccount ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{dt("حفظ صلاحية تقارير GA4")}</Button><span className="text-xs text-slate-500">{settings.gaServiceAccountJsonPresent ? dt("مفتاح القراءة محفوظ بتشفير الخادم") : dt("لم تتم إضافة مفتاح القراءة بعد")}</span></div>
      </div>
      <TestBox platform="ga4" /></PlatformCard>
    <PlatformCard canTest={canTest} blocked={unsaved || saving || !savedSettings || testing !== null} title="Google Ads  Enhanced Conversions" desc="Conversions settings" platform="google_ads" testing={testing} test={test}><Field disabled={!canManage || saving} label="Conversion ID" value={txt(settings.googleAdsConversionId)} onChange={(v) => set("googleAdsConversionId", v || null)} /><Field disabled={!canManage || saving} label="Conversion Label" value={txt(settings.googleAdsConversionLabel)} onChange={(v) => set("googleAdsConversionLabel", v || null)} /><Field disabled={!canManage || saving} label={dt("Customer ID اختياري")} value={txt(settings.googleAdsCustomerId)} onChange={(v) => set("googleAdsCustomerId", v || null)} /><Field disabled={!canManage || saving} label={dt("Conversion Action ID اختياري")} value={txt(settings.googleAdsConversionActionId)} onChange={(v) => set("googleAdsConversionActionId", v || null)} /><Toggle disabled={!canManage || saving} label="Enhanced Conversions Enabled" checked={settings.googleAdsEnhancedConversionsEnabled} onChange={(v) => set("googleAdsEnhancedConversionsEnabled", v)} /><TestBox platform="google_ads" /></PlatformCard>
    <PlatformCard canTest={canTest} blocked={unsaved || saving || !savedSettings || testing !== null} title="TikTok Pixel + Events API" desc="Pixel and server events" platform="tiktok" testing={testing} test={test}><Field disabled={!canManage || saving} label="Pixel Code" value={txt(settings.tiktokPixelId)} onChange={(v) => set("tiktokPixelId", v || null)} />{secretField("tiktokAccessToken", "Access Token")}<Field disabled={!canManage || saving} label={dt("Advertiser ID اختياري")} value={txt(settings.tiktokAdvertiserId)} onChange={(v) => set("tiktokAdvertiserId", v || null)} /><Field disabled={!canManage || saving} label={dt("Test Event Code اختياري")} value={txt(settings.tiktokTestEventCode)} onChange={(v) => set("tiktokTestEventCode", v || null)} /><Toggle disabled={!canManage || saving} label="Events API Enabled" checked={settings.tiktokEventsApiEnabled} onChange={(v) => set("tiktokEventsApiEnabled", v)} /><TestBox platform="tiktok" /></PlatformCard>
    <PlatformCard canTest={canTest} blocked={unsaved || saving || !savedSettings || testing !== null} title="X / Twitter Ads" desc="X Pixel and Conversions API" platform="x" testing={testing} test={test}><Field disabled={!canManage || saving} label="X Pixel ID" value={txt(settings.xPixelId)} onChange={(v) => set("xPixelId", v || null)} /><Field disabled={!canManage || saving} label="X Conversion Event ID" value={txt(settings.xConversionEventId)} onChange={(v) => set("xConversionEventId", v || null)} />{secretField("xAccessToken", "X Access Token")}<Field disabled={!canManage || saving} label="X Ad Account ID" value={txt(settings.xAdAccountId)} onChange={(v) => set("xAdAccountId", v || null)} /><Toggle disabled={!canManage || saving} label="X Conversions API Enabled" checked={settings.xConversionsApiEnabled} onChange={(v) => set("xConversionsApiEnabled", v)} /><TestBox platform="x" /></PlatformCard>

    <ExtraPixelsCard pixels={otherPixels} platforms={["tiktok", "x"]} disabled={!canManage || saving} onChange={(next) => set("extraPixels", [...metaPixels, ...next])} />

    <Card><CardHeader><CardTitle>{dt("خريطة الأحداث")}</CardTitle><CardDescription>{dt("ربط أحداث الموقع بأسماء الأحداث داخل المنصات.")}</CardDescription></CardHeader><CardContent className="overflow-x-auto"><table className="min-w-full text-start text-xs"><thead className="border-b bg-slate-50"><tr>{["Website Event", "Meta", "GA4", "Google Ads", "TikTok", "X"].map((h) => <th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{eventRows.map((r) => <tr key={r[0]} className="border-b last:border-0">{r.map((c, i) => <td key={`${r[0]}-${i}`} className="p-2 font-mono">{c}</td>)}</tr>)}</tbody></table></CardContent></Card>
    </> : null}
    {canManage ? <div className="sticky bottom-4 z-10 flex justify-end"><Button onClick={save} disabled={saving} className="gap-2 shadow-lg">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{dt("حفظ الإعدادات")}</Button></div> : null}
  </div>;
}

function PlatformCard({ title, desc, platform, testing, test, children, canTest, blocked }: { title: string; desc: string; platform: Platform; testing: Platform | null; test: (p: Platform) => void; children: React.ReactNode; canTest: boolean; blocked: boolean }) {
  const sendsRealTest = platform === "meta" || platform === "ga4";
  return <Card role="region" aria-label={title}><CardHeader><CardTitle>{title}</CardTitle><CardDescription>{desc}</CardDescription></CardHeader><CardContent className="space-y-4"><div className="grid gap-3 md:grid-cols-2">{children}</div>{canTest ? <Button onClick={() => test(platform)} disabled={blocked} className="gap-2"><TestTube2 className="h-4 w-4" />{testing === platform ? dt("جاري الاختبار...") : sendsRealTest ? dt("إرسال حدث اختبار") : dt("فحص جاهزية الإعدادات")}</Button> : null}</CardContent></Card>;
}
