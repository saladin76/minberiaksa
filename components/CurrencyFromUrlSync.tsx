"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Cookies from "js-cookie";
import { CURRENCY_CHOICE_COOKIE, resolveCurrency } from "@/lib/minbar/locale-currency";
import {
  isValidCurrencyParam,
  normalizeCurrencyParamToCookie,
} from "@/lib/currency-link";

export const CURRENCY_COOKIE_UPDATED_EVENT = "app:currency-cookie-updated";

/** Lets client UI (e.g. `CurrencySelector`) react without a full page refresh. */
function dispatchCurrencyCookieUpdated(code: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(CURRENCY_COOKIE_UPDATED_EVENT, { detail: { code } })
  );
}

/**
 * Syncs `?currency=` from the URL into the `currency` cookie, then strips
 * the param from the URL so shared links apply the currency silently.
 * When there is no URL param, ensures a default cookie (`USD`) if none is set.
 */
export function CurrencyFromUrlSync() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    const raw = searchParams.get("currency");
    if (raw && isValidCurrencyParam(raw)) {
      const normalized = normalizeCurrencyParamToCookie(raw);
      Cookies.set("currency", normalized, { expires: 365 });
      // A link that names a currency is as deliberate as using the switcher.
      Cookies.set(CURRENCY_CHOICE_COOKIE, "1", { expires: 365 });
      dispatchCurrencyCookieUpdated(normalized);

      // Strip ?currency= from the URL so it doesn't persist
      const params = new URLSearchParams(searchParams.toString());
      params.delete("currency");
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname);
      return;
    }
    if (!Cookies.get("currency")) {
      /* The proxy picks a currency from the visitor's country on a first
         visit; this runs only when it could not (no country in the edge
         headers). The language is a better guess then than a flat USD: a
         reader on the Turkish pages is quoted lira. */
      const fallback = resolveCurrency({ pathname, chosen: null, picked: false }) || "USD";
      Cookies.set("currency", fallback, { expires: 365 });
      dispatchCurrencyCookieUpdated(fallback);
    }
  }, [searchParams, pathname, router]);

  return null;
}
