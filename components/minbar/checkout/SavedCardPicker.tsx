"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { CreditCard, Plus } from "lucide-react";

export type SavedCardOption = {
  id: string; last4: string; cardType: string; expiryDate: string;
  nickname?: string | null;
};

export function SavedCardPicker({ cards, value, onChange, disabled = false }: {
  cards: SavedCardOption[]; value: string | null; onChange: (id: string) => void; disabled?: boolean;
}) {
  const t = useTranslations("DonationDialog"), name = useId();
  if (!cards.length) return null;
  return (
    <fieldset disabled={disabled} className="min-w-0 border-0 p-0" data-clarity-mask="True" data-hj-suppress="" data-private="">
      <legend className="mb-2 text-sm font-bold">{t("savedCards")}</legend>
      <div className="saved-card-options grid grid-cols-3 gap-1.5 sm:grid-cols-2 sm:gap-2 lg:grid-cols-3 xl:grid-cols-4">
        {cards.map(card => (
          <label key={card.id} className={`saved-card-option flex min-h-16 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border p-1.5 text-center transition-colors focus-within:ring-2 focus-within:ring-[var(--gold,#D39A27)] sm:flex-row sm:items-center sm:justify-start sm:gap-2.5 sm:p-2.5 sm:text-start ${value === card.id ? "border-[#a93428] bg-[#a93428]/5" : "border-slate-200 bg-white hover:border-slate-400"}`}>
            <input type="radio" name={name} value={card.id} checked={value === card.id} onChange={() => onChange(card.id)} className="size-4 shrink-0 accent-[#a93428]" />
            <CreditCard size={19} aria-hidden="true" className="hidden shrink-0 text-[#a93428] sm:block" />
            <span className="min-w-0 flex-1">
              <span dir="ltr" className="flex flex-wrap items-center justify-center gap-x-1 text-[11px] font-bold sm:justify-start sm:gap-x-2 sm:text-xs"><span className="hidden text-[10px] uppercase sm:inline">{card.cardType}</span><bdi className="whitespace-nowrap tracking-wide">•••• {card.last4}</bdi><bdi className="whitespace-nowrap text-[10px] font-normal text-slate-500 sm:hidden">{card.expiryDate}</bdi></span>
              <span className="mt-0.5 hidden text-[11px] text-slate-500 sm:block">{t("expires")} <bdi>{card.expiryDate}</bdi></span>
            </span>
          </label>
        ))}
        <label className={`saved-card-option flex min-h-16 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed p-1.5 text-center focus-within:ring-2 focus-within:ring-[var(--gold,#D39A27)] sm:flex-row sm:justify-start sm:gap-2.5 sm:p-2.5 sm:text-start ${!value ? "border-[#a93428] bg-[#a93428]/5" : "border-slate-300 bg-white hover:border-slate-400"}`}>
          <input type="radio" name={name} value="" checked={!value} onChange={() => onChange("")} className="size-4 shrink-0 accent-[#a93428]" />
          <Plus size={19} aria-hidden="true" className="shrink-0" /><span className="text-[11px] font-semibold sm:text-xs">{t("useNewCard")}</span>
        </label>
      </div>
    </fieldset>
  );
}
