"use client";

import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import { Plus, Star, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dashIntl, dt } from "@/lib/dashboard/i18n";
import { MAX_EXTRA_PIXEL_NAME_LENGTH, isValidPixelId, type ExtraPixel, type PixelCountryMode } from "@/lib/tracking/extra-pixels";

type DonationCountry = { code: string; donations: number };

export function countryLabel(code: string): string {
  try { return new Intl.DisplayNames([dashIntl("ar-EG")], { type: "region" }).of(code) ?? code; } catch { return code; }
}

function newKey() { return `px${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; }

/** Countries paid donations come from, for the picker (not free-typed codes). */
function useDonationCountries(): { countries: DonationCountry[]; loaded: boolean } {
  const [state, setState] = useState<{ countries: DonationCountry[]; loaded: boolean }>({ countries: [], loaded: false });
  useEffect(() => {
    let alive = true;
    axios.get<{ countries?: DonationCountry[] }>("/api/admin/tracking/donation-countries")
      .then((res) => { if (alive) setState({ countries: res.data.countries ?? [], loaded: true }); })
      .catch(() => { if (alive) setState({ countries: [], loaded: true }); });
    return () => { alive = false; };
  }, []);
  return state;
}

function CountryPicker({ selected, options, disabled, onChange }: { selected: string[]; options: DonationCountry[]; disabled: boolean; onChange: (next: string[]) => void }) {
  const available = options.filter((o) => !selected.includes(o.code));
  const counts = new Map(options.map((o) => [o.code, o.donations]));
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-1.5">
      {selected.length === 0 ? <span className="text-xs text-slate-500">{dt("لم تُختر دول بعد")}</span> : null}
      {selected.map((code) => <span key={code} className="inline-flex items-center gap-1 rounded-full border bg-slate-50 px-2 py-1 text-xs">
        {countryLabel(code)} <span className="font-mono text-slate-400">{code}</span>
        <button type="button" disabled={disabled} aria-label={`${dt("إزالة")} ${countryLabel(code)}`} onClick={() => onChange(selected.filter((c) => c !== code))}><X className="h-3 w-3" /></button>
      </span>)}
    </div>
    <select disabled={disabled || available.length === 0} className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs" value="" onChange={(e) => { if (e.target.value) onChange([...selected, e.target.value]); }}>
      <option value="">{available.length ? dt("أضف دولة (من الدول التي تأتي منها تبرعات)") : dt("لا توجد دول أخرى متاحة")}</option>
      {available.map((o) => <option key={o.code} value={o.code}>{countryLabel(o.code)} ({o.code}) — {counts.get(o.code)} {dt("تبرع")}</option>)}
    </select>
  </div>;
}

/**
 * Additional Meta pixels. Each one can be limited to chosen countries; the one
 * Conversion API token of the main pixel feeds all of them server-side.
 */
export default function MetaPixelsCard({ mainPixelId, pixels, disabled, onChange, onPromote }: {
  mainPixelId: string | null;
  pixels: ExtraPixel[];
  disabled: boolean;
  onChange: (next: ExtraPixel[]) => void;
  onPromote: (pixel: ExtraPixel) => void;
}) {
  const { countries, loaded } = useDonationCountries();
  const update = (id: string, patch: Partial<ExtraPixel>) => onChange(pixels.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const errors = useMemo(() => Object.fromEntries(pixels.map((p, i) => {
    const id = p.pixelId.trim();
    let err: string | null = null;
    if (!p.name.trim()) err = dt("اكتب اسمًا للبكسل حتى تعرفه لاحقًا");
    else if (!id) err = dt("أدخل معرّف البكسل");
    else if (!isValidPixelId("meta", id)) err = dt("صيغة المعرّف غير صحيحة لهذه المنصة");
    else if (id === (mainPixelId ?? "").trim()) err = dt("هذا هو البكسل الرئيسي بالفعل");
    else if (pixels.some((o, j) => j !== i && o.pixelId.trim() === id)) err = dt("هذا البكسل مضاف مرتين");
    else if (p.countryMode !== "all" && p.countries.length === 0) err = dt("اختر دولة واحدة على الأقل");
    return [p.id, err];
  })), [pixels, mainPixelId]);
  const add = () => onChange([...pixels, { id: newKey(), platform: "meta", pixelId: "", name: "", enabled: true, countryMode: "only", countries: [] }]);
  return <Card role="region" aria-label={dt("بكسلات Meta الإضافية")}>
    <CardHeader>
      <CardTitle>{dt("بكسلات Meta الإضافية (حسب الدولة)")}</CardTitle>
      <CardDescription>{dt("البكسل الرئيسي يعمل لكل الزوار. كل بكسل إضافي يمكن تخصيصه لدول معينة، ويستقبل أحداث المتصفح والخادم لزوار تلك الدول فقط عبر Conversion API واحد.")}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      {pixels.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-center text-xs text-slate-500">{dt("لا توجد بكسلات إضافية بعد.")}</p> : null}
      {!loaded ? null : countries.length === 0 ? <p className="text-xs text-amber-700">{dt("لا توجد بعد تبرعات مدفوعة بدولة مسجّلة، فلا توجد دول للاختيار.")}</p> : null}
      {pixels.map((pixel) => <div key={pixel.id} className="space-y-3 rounded-xl border bg-slate-50/50 p-3">
        <div className="grid gap-3 md:grid-cols-[1.3fr_1.2fr_auto] md:items-end">
          <div className="space-y-1.5"><Label className="text-xs text-slate-600">{dt("اسم البكسل")}</Label><Input disabled={disabled} className="text-xs" placeholder={dt("مثال: حملة رمضان - الخليج")} value={pixel.name} onChange={(e) => update(pixel.id, { name: e.target.value.slice(0, MAX_EXTRA_PIXEL_NAME_LENGTH) })} /></div>
          <div className="space-y-1.5"><Label className="text-xs text-slate-600">Pixel ID</Label><Input disabled={disabled} className="font-mono text-xs" placeholder="1234567890123456" value={pixel.pixelId} onChange={(e) => update(pixel.id, { pixelId: e.target.value.trim() })} /></div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 rounded-lg border bg-white p-2 text-xs"><input type="checkbox" disabled={disabled} checked={pixel.enabled} onChange={(e) => update(pixel.id, { enabled: e.target.checked })} />{dt("مفعّل")}</label>
            <Button type="button" variant="outline" size="icon" disabled={disabled || Boolean(errors[pixel.id])} title={dt("اجعله البكسل الرئيسي")} aria-label={dt("اجعله البكسل الرئيسي")} onClick={() => onPromote(pixel)}><Star className="h-4 w-4 text-amber-600" /></Button>
            <Button type="button" variant="outline" size="icon" disabled={disabled} aria-label={dt("حذف البكسل")} onClick={() => onChange(pixels.filter((p) => p.id !== pixel.id))}><Trash2 className="h-4 w-4 text-rose-600" /></Button>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-[0.9fr_2fr]">
          <div className="space-y-1.5"><Label className="text-xs text-slate-600">{dt("الدول")}</Label>
            <select disabled={disabled} className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs" value={pixel.countryMode} onChange={(e) => update(pixel.id, { countryMode: e.target.value as PixelCountryMode, countries: e.target.value === "all" ? [] : pixel.countries })}>
              <option value="all">{dt("كل الدول")}</option><option value="only">{dt("هذه الدول فقط")}</option><option value="except">{dt("كل الدول عدا")}</option>
            </select></div>
          {pixel.countryMode === "all" ? <div /> : <CountryPicker selected={pixel.countries} options={countries} disabled={disabled} onChange={(next) => update(pixel.id, { countries: next })} />}
        </div>
        {errors[pixel.id] ? <p role="alert" className="text-xs text-rose-600">{errors[pixel.id]}</p> : null}
      </div>)}
      <Button type="button" variant="outline" disabled={disabled} className="gap-2" onClick={add}><Plus className="h-4 w-4" />{dt("إضافة بكسل لدولة")}</Button>
    </CardContent>
  </Card>;
}
