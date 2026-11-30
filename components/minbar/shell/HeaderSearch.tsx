"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { localeDirection } from "@/lib/locales";
import type { PublicSearchItem } from "@/lib/minbar/public-search";

const magnifier = <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.7" /><path d="m16 16 5 5" /></svg>;
/**
 * The site search. `toggle` (default) is the header's magnifier button with a
 * dropdown panel; `inline` is the same form and results always shown, for the
 * phone menu drawer, which calls `onNavigate` so it can close itself.
 */
export default function HeaderSearch({ variant = "toggle", onNavigate }: { variant?: "toggle" | "inline"; onNavigate?: () => void } = {}) {
  const inline = variant === "inline";
  const locale = useLocale();
  const router = useRouter();
  const direction = localeDirection(locale);
  const t = useTranslations("Navbar.siteSearch");
  const [openState, setOpen] = useState(false);
  const open = inline || openState;
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<PublicSearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Inline lives in an already-open drawer: no auto-focus (it would raise the
    // phone keyboard over the menu) and no click-outside closing.
    if (!open || inline) return;
    inputRef.current?.focus();
    const onDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open, inline]);
  useEffect(() => {
    if (!open || query.trim().length < 2) return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setFailed(false);
      void fetch(`/api/minbar/search?locale=${encodeURIComponent(locale)}&q=${encodeURIComponent(query.trim())}`, { signal: abort.signal })
        .then(async response => { if (!response.ok) throw new Error("search"); return await response.json() as { items: PublicSearchItem[] }; })
        .then(result => { if (!abort.signal.aborted) setItems(result.items); })
        .catch(() => { if (!abort.signal.aborted) setFailed(true); })
        .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    }, 250);
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [locale, open, query]);
  const short = query.trim().length < 2;
  const submit = () => {
    if (short) return;
    setOpen(false);
    onNavigate?.();
    router.push(`/${locale}/search?q=${encodeURIComponent(query.trim().slice(0, 90))}`);
  };
  return <div className={inline ? "mia-header-search mia-header-search--inline" : "mia-header-search"} ref={wrapRef} dir={direction}>
    {!inline && <button type="button" className="mia-header-search__toggle" aria-expanded={open} aria-controls="mia-header-search-panel" aria-label={t("toggleLabel")} title={t("toggleTitle")} onClick={() => setOpen(v => !v)}>{magnifier}</button>}
    {open && <div className="mia-header-search__panel" id={inline ? undefined : "mia-header-search-panel"}>
      <form role="search" onSubmit={event => { event.preventDefault(); submit(); }} className="mia-header-search__form">
        <label htmlFor={inline ? "mia-menu-query" : "mia-header-query"}>{t("label")}</label>
        <div className="mia-header-search__input"><span aria-hidden="true">{magnifier}</span><input id={inline ? "mia-menu-query" : "mia-header-query"} ref={inputRef} value={query} maxLength={90} onChange={event => { setQuery(event.target.value); setItems([]); }} autoComplete="off" placeholder={t("placeholder")}/><button disabled={short} type="submit">{t("submit")}</button></div>
      </form>
      <div className="mia-header-search__results" aria-live="polite">
        {!short && loading ? <p>{t("searching")}</p> : failed ? <p>{t("unavailable")}</p> : !short && !loading && !items.length ? <p>{t("empty")}</p> : items.map(item => <Link key={item.id} href={item.href} onClick={() => { setOpen(false); onNavigate?.(); }}><small>{item.type === "project" ? t("typeProject") : item.type === "news" ? t("typeNews") : t("typeArticle")}</small><b>{item.title}</b></Link>)}
      </div>
      {!short && <button className="mia-header-search__all" type="button" onClick={submit}>{t("viewAll")}</button>}
    </div>}
  </div>;
}
