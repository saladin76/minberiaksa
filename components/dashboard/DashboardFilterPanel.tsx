"use client";
import { useId, useState, type ReactNode } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { dt } from "@/lib/dashboard/i18n";

/**
 * A folding holder for a page's filters. By default it folds on phones only and is always open from the
 * `sm` breakpoint up. With `collapseOnDesktop` it folds at every width and starts closed, and its toggle
 * shows `activeCount` so filters in force are never hidden without a sign.
 */
export function DashboardFilterPanel({ children, collapseOnDesktop = false, activeCount = 0 }: { children: ReactNode; collapseOnDesktop?: boolean; activeCount?: number }) {
  const [open, setOpen] = useState(false), id = useId();
  return <div><button type="button" data-filter-toggle aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)} className={`mb-3 flex min-h-11 w-full items-center justify-between rounded-xl border bg-slate-50 px-3 text-sm ${collapseOnDesktop ? "" : "sm:hidden"}`}><span className="flex items-center gap-2"><SlidersHorizontal size={16} />{collapseOnDesktop ? dt("الفلاتر") : dt("الفلاتر والفترة")}{collapseOnDesktop && activeCount > 0 ? <span className="rounded-full bg-brand px-2 py-0.5 text-[11px] font-semibold text-white" aria-label={dt("{0} فلاتر مفعّلة", [activeCount])}>{activeCount}</span> : null}</span><ChevronDown size={16} className={open ? "rotate-180" : ""} /></button><div id={id} className={`${open ? "block" : "hidden"} space-y-4 ${collapseOnDesktop ? "" : "sm:block"}`}>{children}</div></div>;
}
