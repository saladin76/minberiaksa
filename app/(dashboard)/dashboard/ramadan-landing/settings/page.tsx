"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Save, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { readDashboardJson } from "@/lib/dashboard/read-json";
import { dashDir, dt, dtMaybe } from "@/lib/dashboard/i18n";
import { useDashboardUnsavedChanges } from "@/hooks/useDashboardUnsavedChanges";
import { defaultDoorMapping, type RamadanLandingSettings, type RamadanLandingRegion } from "@/lib/minbar/ramadan-landing-settings";

type Document = { settings: RamadanLandingSettings; revision: string | null; projects: { id: string; title: string }[] };
const endpoint = "/api/admin/ramadan-landing-settings";
const REGION_LABEL: Record<RamadanLandingRegion, string> = { quds: dt("القدس"), gaza: dt("غزة"), both: dt("القدس وغزة") };
/* The currencies worth a box here: the ones donors actually give in. Any other
   supported currency keeps converting the USD list, which is the sane default
   for a currency nobody has priced by hand. */
const CURRENCY_FIELDS = ["TRY", "EUR", "GBP", "SAR"] as const;

export default function RamadanLandingSettingsPage() {
  const [document, setDocument] = useState<Document | null>(null), [draft, setDraft] = useState<RamadanLandingSettings | null>(null);
  const [error, setError] = useState(""), [saved, setSaved] = useState(false), [saving, setSaving] = useState(false), [attempt, setAttempt] = useState(0), [search, setSearch] = useState("");
  // The quick-donate amounts are edited as free text ("25, 50, 100") and only
  // parsed into draft.quickAmounts on save (so a stray comma or trailing
  // space mid-edit never corrupts the draft). `initialAmountsText` is the
  // text's own saved baseline, so editing only this field still makes the
  // page dirty  compared alongside `draft` below, not instead of it.
  const [amountsText, setAmountsText] = useState(""), [initialAmountsText, setInitialAmountsText] = useState("");
  /* The per-currency chips are edited as free text too, one line per currency,
     and parsed on save for the same reason as the USD list above. */
  const [perCurrencyText, setPerCurrencyText] = useState<Record<string, string>>({}), [initialPerCurrencyText, setInitialPerCurrencyText] = useState<Record<string, string>>({});
  const request = useRef<AbortController | null>(null);
  const dirty = Boolean(document && draft && (JSON.stringify(document.settings) !== JSON.stringify(draft) || amountsText !== initialAmountsText || JSON.stringify(perCurrencyText) !== JSON.stringify(initialPerCurrencyText)));
  useDashboardUnsavedChanges(dirty);

  useEffect(() => {
    const controller = new AbortController(); request.current = controller;
    setDocument(null); setDraft(null); setError("");
    void readDashboardJson<Document>(endpoint, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      setDocument(data); setDraft(structuredClone(data.settings));
      const loadedAmountsText = data.settings.quickAmounts.join(", ");
      setAmountsText(loadedAmountsText); setInitialAmountsText(loadedAmountsText);
      const loadedPerCurrency = Object.fromEntries(CURRENCY_FIELDS.map((currency) => [currency, (data.settings.quickAmountsByCurrency?.[currency] ?? []).join(", ")]));
      setPerCurrencyText(loadedPerCurrency); setInitialPerCurrencyText(loadedPerCurrency);
    }).catch((error) => { if (!controller.signal.aborted) setError(error instanceof Error ? dtMaybe(error.message) : dt("تعذر تحميل إعدادات صفحة رمضان")); });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => { if (!saved) return; const timer = setTimeout(() => setSaved(false), 6500); return () => clearTimeout(timer); }, [saved]);

  const titles = new Map(document?.projects.map((project) => [project.id, project.title]) ?? []);
  const set = <K extends keyof RamadanLandingSettings>(key: K, value: RamadanLandingSettings[K]) => setDraft((previous) => (previous ? { ...previous, [key]: value } : previous));

  function toggleProject(id: string, checked: boolean) {
    setDraft((previous) => {
      if (!previous) return previous;
      const projects = checked ? [...previous.projects, { projectId: id, region: "both" as RamadanLandingRegion }] : previous.projects.filter((p) => p.projectId !== id);
      const doors = previous.doors.map((door) => (door.projectId === id && !checked ? { ...door, projectId: null } : door));
      return { ...previous, projects, doors };
    });
  }
  /* Projects given the same card name become one card with a region selector.
     Empty is stored as no key at all, which is how a project with a card of
     its own has always looked. */
  function setGroup(id: string, group: string) {
    setDraft((previous) => (previous ? { ...previous, projects: previous.projects.map((p) => (p.projectId === id ? { ...p, group } : p)) } : previous));
  }

  function setRegion(id: string, region: RamadanLandingRegion) {
    setDraft((previous) => (previous ? { ...previous, projects: previous.projects.map((p) => (p.projectId === id ? { ...p, region } : p)) } : previous));
  }
  function setDoor(day: number, projectId: string | null) {
    setDraft((previous) => (previous ? { ...previous, doors: previous.doors.map((door) => (door.day === day ? { ...door, projectId } : door)) } : previous));
  }
  function autoFillDoors() {
    setDraft((previous) => (previous ? { ...previous, doors: defaultDoorMapping(previous.projects) } : previous));
  }
  function reload() {
    if (dirty && !window.confirm(dt("إعادة التحميل ستستبدل التغييرات غير المحفوظة. هل تريد المتابعة؟"))) return;
    setSaved(false); setAttempt((value) => value + 1);
  }
  async function save() {
    if (!draft || !document || saving) return;
    const parseList = (text: string) => text.split(",").map((part) => Number(part.trim())).filter((n) => Number.isFinite(n) && n > 0);
    const quickAmounts = parseList(amountsText);
    /* A currency whose box is left empty keeps no entry at all, which is what
       tells the page to convert the USD list for it instead. */
    const quickAmountsByCurrency = Object.fromEntries(
      CURRENCY_FIELDS.map((currency) => [currency, parseList(perCurrencyText[currency] ?? "")]).filter(([, values]) => (values as number[]).length),
    ) as Record<string, number[]>;
    const projects = draft.projects.map((link) => {
      const group = (link.group ?? "").trim();
      if (group) return { ...link, group };
      return Object.fromEntries(Object.entries(link).filter(([key]) => key !== "group")) as typeof link;
    });
    const toSave: RamadanLandingSettings = { ...draft, projects, quickAmounts: quickAmounts.length ? quickAmounts : draft.quickAmounts, quickAmountsByCurrency };
    setSaving(true); setError(""); setSaved(false);
    try {
      const response = await fetch(endpoint, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings: toSave, revision: document.revision }), signal: AbortSignal.any([request.current!.signal, AbortSignal.timeout(20_000)]) });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.revision) throw new Error(result?.error || dt("تعذر حفظ إعدادات صفحة رمضان"));
      const verified = await readDashboardJson<Document>(endpoint, request.current!.signal);
      if (verified.revision !== result.revision) throw new Error(dt("تغيرت الإعدادات لدى مسؤول آخر. أعد تحميلها قبل الحفظ."));
      setDocument(verified); setDraft(structuredClone(verified.settings));
      const savedPerCurrency = Object.fromEntries(CURRENCY_FIELDS.map((currency) => [currency, (verified.settings.quickAmountsByCurrency?.[currency] ?? []).join(", ")]));
      setPerCurrencyText(savedPerCurrency); setInitialPerCurrencyText(savedPerCurrency);
      const savedAmountsText = verified.settings.quickAmounts.join(", ");
      setAmountsText(savedAmountsText); setInitialAmountsText(savedAmountsText); setSaved(true);
    } catch (error) { if (!request.current?.signal.aborted) setError(error instanceof Error ? dtMaybe(error.message) : dt("تعذر حفظ إعدادات صفحة رمضان")); }
    finally { setSaving(false); }
  }

  return <div className="mx-auto max-w-6xl space-y-5 pb-10" dir={dashDir()}>
    <header className="sticky top-20 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white/95 p-4 shadow-sm">
      <div><h1 className="text-xl font-bold">{dt("إعدادات صفحة رمضان")}</h1><p className="mt-1 text-sm text-slate-500">{dt("صفحة \"رمضان\" العامة الجديدة: الأبواب الثلاثون، والتبرع السريع، وزكاة الفطر  منفصلة عن إعدادات جدولة رمضان.")}</p></div>
      <Button type="button" disabled={!dirty || saving} onClick={() => void save()}>{saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Save className="me-2 h-4 w-4" />}{saving ? dt("جار الحفظ…") : dt("حفظ التغييرات")}</Button>
    </header>
    {error ? <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}<Button type="button" variant="outline" className="ms-3" disabled={saving} onClick={reload}>{document ? dt("إعادة تحميل الإعدادات") : dt("إعادة المحاولة")}</Button></div> : null}
    {saved && !dirty ? <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{dt("تم الحفظ والتحقق من النسخة المحفوظة")}</p> : null}
    {!document && !error ? <p role="status" className="p-8 text-center">{dt("جارٍ التحميل…")}</p> : null}
    {document && draft ? <fieldset disabled={saving} className="space-y-5">
      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">{dt("حالة الصفحة")}</h2><span className={draft.enabled ? "rounded-full bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-800" : "rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-700"}>{draft.enabled ? dt("مفعّلة") : dt("موقوفة")}</span></div>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5" checked={draft.enabled} onChange={(event) => set("enabled", event.target.checked)} />{dt("تفعيل صفحة رمضان للزوار على المسار /ramadan")}</label>
        <p className="text-sm text-slate-500">{dt("أزرار التبرع على هذه الصفحة تضيف إلى السلة وتكمل الدفع كبقية الموقع.")}</p>
      </Card>

      <Card className="space-y-4 p-5"><h2 className="text-lg font-bold">{dt("التبرع السريع وزكاة الفطر")}</h2>
        <label className="block space-y-2 text-sm"><span>{dt("المبالغ السريعة بالدولار (مفصولة بفاصلة)")}</span><input className="w-full rounded-lg border p-3" dir="ltr" value={amountsText} onChange={(event) => setAmountsText(event.target.value)} placeholder="25, 50, 100" /></label>
        <label className="block space-y-2 text-sm"><span>{dt("زكاة الفطر للفرد بالدولار (قبل تحديثها قرب رمضان)")}</span><input type="number" min={0} step="0.5" dir="ltr" className="w-full max-w-xs rounded-lg border p-3" value={draft.zakatFitrPerPerson} onChange={(event) => set("zakatFitrPerPerson", Number(event.target.value) || 0)} /></label>
        <p className="text-sm text-slate-500">{dt("المبالغ أعلاه بالدولار وتُحوَّل بسعر الصرف، فتظهر للزائر بأرقام مكسورة مثل ₺10,295. اكتب هنا المبالغ التي تريدها لكل عملة وستظهر كما كتبتها بالضبط. اترك العملة فارغة لتبقى محوَّلة.")}</p>
        <div className="grid gap-4 md:grid-cols-2">
          {CURRENCY_FIELDS.map((currency) => (
            <div key={currency} className="space-y-2 rounded-lg border p-3">
              <div className="text-sm font-semibold">{currency}</div>
              <label className="block space-y-1 text-xs"><span>{dt("المبالغ السريعة (مفصولة بفاصلة)")}</span>
                <input className="w-full rounded-lg border p-2" dir="ltr" value={perCurrencyText[currency] ?? ""} placeholder={dt("اتركه فارغًا للتحويل التلقائي")}
                  onChange={(event) => setPerCurrencyText((previous) => ({ ...previous, [currency]: event.target.value }))} /></label>
              <label className="block space-y-1 text-xs"><span>{dt("زكاة الفطر للفرد")}</span>
                <input type="number" min={0} step="1" dir="ltr" className="w-full rounded-lg border p-2" value={draft.zakatFitrByCurrency?.[currency] ?? ""} placeholder={dt("اتركه فارغًا للتحويل التلقائي")}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    set("zakatFitrByCurrency", (() => { const next = { ...(draft.zakatFitrByCurrency ?? {}) }; if (Number.isFinite(value) && value > 0) next[currency] = value; else delete next[currency]; return next; })());
                  }} /></label>
            </div>
          ))}
        </div>
      </Card>

      <Card className="space-y-4 p-5"><h2 className="text-lg font-bold">{dt("مشاريع صفحة رمضان")}</h2><p className="text-sm text-slate-500">{dt("المشاريع التي تظهر في شبكة \"مشاريع رمضان\" وتُربط بالأبواب الثلاثين. صنّف كل مشروع بالقدس أو غزة لتصفيته في شريط \"الكل / القدس / غزة\".")}</p>
        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <label className="block text-sm">{dt("البحث في المشاريع")}<input className="mt-2 w-full rounded-lg border p-3" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
            <div className="mt-3 max-h-80 space-y-1 overflow-y-auto rounded-lg border p-2">
              {document.projects.filter((project) => project.title.toLowerCase().includes(search.toLowerCase())).map((project) => (
                <label key={project.id} className="flex items-center gap-2 rounded-lg p-2 text-sm hover:bg-slate-50">
                  <input type="checkbox" checked={draft.projects.some((p) => p.projectId === project.id)} onChange={(event) => toggleProject(project.id, event.target.checked)} />
                  {project.title}
                </label>
              ))}
            </div>
          </div>
          <div>
            <h3 className="mb-3 text-sm font-semibold">{dt("المشاريع المختارة وتصنيفها")}</h3>
            <p className="mb-3 text-sm text-slate-500">{dt("اكتب نفس «اسم الكارت المشترك» على عدة مشاريع ليظهروا كارتًا واحدًا فيه اختيار المنطقة، لكل منطقة سعرها وزرارها. اتركه فارغًا ليكون للمشروع كارت مستقل.")}</p>
            {!draft.projects.length ? <p className="rounded-lg bg-amber-50 p-3 text-sm">{dt("اختر مشروعًا منشورًا واحدًا على الأقل")}</p> : <ul className="space-y-2">
              {draft.projects.map((link) => (
                <li key={link.projectId} className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
                  <span className="min-w-0 flex-1 break-words text-sm">{titles.get(link.projectId) || dt("مشروع لم يعد منشورًا")}</span>
                  <select className="rounded-lg border p-2 text-sm" value={link.region} onChange={(event) => setRegion(link.projectId, event.target.value as RamadanLandingRegion)}>
                    {(Object.keys(REGION_LABEL) as RamadanLandingRegion[]).map((region) => <option key={region} value={region}>{REGION_LABEL[region]}</option>)}
                  </select>
                  <input className="w-44 rounded-lg border p-2 text-sm" value={link.group ?? ""} placeholder={dt("اسم كارت مشترك (اختياري)")}
                    onChange={(event) => setGroup(link.projectId, event.target.value)} />
                  <Button variant="ghost" type="button" onClick={() => toggleProject(link.projectId, false)}>{dt("إزالة")}</Button>
                </li>
              ))}
            </ul>}
          </div>
        </div>
      </Card>

      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-bold">{dt("الأبواب الثلاثون")}</h2><p className="mt-1 text-sm text-slate-500">{dt("كل يوم من رمضان بابٌ على مشروع واحد. الفريق هو من يربطها؛ الزر التالي يعيد تعبئتها تلقائيًا وبالتساوي من المشاريع المختارة أعلاه.")}</p></div>
          <Button type="button" variant="outline" disabled={!draft.projects.length} onClick={autoFillDoors}><Wand2 className="me-2 h-4 w-4" />{dt("تعبئة تلقائية من المشاريع المختارة")}</Button>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
          {draft.doors.map((door) => (
            <label key={door.day} className="space-y-1 rounded-lg border p-2 text-xs">
              <span className="font-semibold">{dt("يوم {0}", [door.day])}{door.day >= 21 ? <span className="ms-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-amber-800">{dt("العشر الأواخر")}</span> : null}</span>
              <select className="w-full rounded border p-1.5" value={door.projectId ?? ""} onChange={(event) => setDoor(door.day, event.target.value || null)}>
                <option value="">{dt("— بدون —")}</option>
                {draft.projects.map((p) => <option key={p.projectId} value={p.projectId}>{titles.get(p.projectId) || p.projectId}</option>)}
              </select>
            </label>
          ))}
        </div>
      </Card>

      <Card className="space-y-4 p-5"><h2 className="text-lg font-bold">{dt("رمضان الماضي بعطائكم")}</h2><p className="text-sm text-slate-500">{dt("أرقام القسم الختامي في الصفحة. تبقى الصفحة تعرضها بوسم \"سيتم التحقق منها\" حتى تفعّل خانة التحقق أدناه، فلا تُنشر أرقام غير مؤكدة كحقيقة.")}</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block space-y-2 text-sm"><span>{dt("عدد وجبات الإفطار")}</span><input type="number" min={0} dir="ltr" className="w-full rounded-lg border p-3" value={draft.lastYear.meals} onChange={(event) => set("lastYear", { ...draft.lastYear, meals: Number(event.target.value) || 0 })} /></label>
          <label className="block space-y-2 text-sm"><span>{dt("عدد السلال الرمضانية")}</span><input type="number" min={0} dir="ltr" className="w-full rounded-lg border p-3" value={draft.lastYear.baskets} onChange={(event) => set("lastYear", { ...draft.lastYear, baskets: Number(event.target.value) || 0 })} /></label>
          <label className="block space-y-2 text-sm"><span>{dt("أسر وصلتها الزكاة")}</span><input type="number" min={0} dir="ltr" className="w-full rounded-lg border p-3" value={draft.lastYear.zakatFamilies} onChange={(event) => set("lastYear", { ...draft.lastYear, zakatFamilies: Number(event.target.value) || 0 })} /></label>
          <label className="block space-y-2 text-sm"><span>{dt("مستفيدون من زكاة الفطر")}</span><input type="number" min={0} dir="ltr" className="w-full rounded-lg border p-3" value={draft.lastYear.fitrBeneficiaries} onChange={(event) => set("lastYear", { ...draft.lastYear, fitrBeneficiaries: Number(event.target.value) || 0 })} /></label>
        </div>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5" checked={draft.lastYear.verified} onChange={(event) => set("lastYear", { ...draft.lastYear, verified: event.target.checked })} />{dt("هذه الأرقام نهائية ومُراجَعة  اعرضها كحقيقة بدل \"سيتم التحقق منها\"")}</label>
      </Card>
    </fieldset> : null}
  </div>;
}
