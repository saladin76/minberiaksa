"use client";

import { useEffect } from "react";
import { dt } from "@/lib/dashboard/i18n";

/** Lets shell controls check for a draft before they mutate cookies or reload. */
export const CHECK_DASHBOARD_DRAFT = "dashboard:check-unsaved-draft";

export function useDashboardUnsavedChanges(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const protect = (event: Event) => event.preventDefault();
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    // The browser only asks on reload and close. A press on a dashboard link (the side menu, "back to list")
    // moves inside the app without asking, and that is where long edits were lost: ask there as well.
    const leave = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
      const to = new URL(link.href, window.location.href);
      if (to.origin !== window.location.origin || (to.pathname === window.location.pathname && to.search === window.location.search)) return;
      if (!window.confirm(dt("توجد تعديلات غير محفوظة. مغادرة المحرر؟"))) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener(CHECK_DASHBOARD_DRAFT, protect);
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", leave, true);
    return () => {
      window.removeEventListener(CHECK_DASHBOARD_DRAFT, protect);
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", leave, true);
    };
  }, [dirty]);
}
