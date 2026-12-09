"use client";

import { useEffect, useState } from "react";
import { Link2, ChartNoAxesCombined, Scale } from "lucide-react";
import TrackingLinkBuilder from "./TrackingLinkBuilder";
import CampaignLinksPanel from "./CampaignLinksPanel";
import { ReconciliationTab } from "../../../ads/_components/ReconciliationTab";
import MetaAdAccountsPanel from "./MetaAdAccountsPanel";
import { dt } from "@/lib/dashboard/i18n";

/**
 * `canReconcile`: the site-against-Meta comparison used to live only on the legacy /dashboard/ads
 * page, which is not in the sidebar, so nobody who needed it could find it. It is a tab here, where
 * campaign attribution is actually read. Shown only to those the reconcile API will answer.
 */
export default function AttributionWorkspace({ canExport, canReconcile = false, canManageConnections = false }: { canExport: boolean; canReconcile?: boolean; canManageConnections?: boolean }) {
  const [syncedAt, setSyncedAt] = useState(0);
  const tabIds = canReconcile ? ["builder", "links", "meta"] : ["builder", "links"];
  const [metaVisited, setMetaVisited] = useState(false);
  const [active, setActive] = useState("builder");
  const [linksVisited, setLinksVisited] = useState(false);
  useEffect(() => {
    const sync = () => { const hash = window.location.hash.slice(1); const next = hash === "links" || (hash === "meta" && canReconcile) ? hash : "builder"; setActive(next); if (next === "links") setLinksVisited(true); if (next === "meta") setMetaVisited(true); };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [canReconcile]);
  const select = (next: string) => { setActive(next); if (next === "links") setLinksVisited(true); if (next === "meta") setMetaVisited(true); window.location.hash = next; };
  return <div className="space-y-5">
    <div role="tablist" aria-label={dt("روابط الحملات")} className="flex w-full gap-1 rounded-xl border bg-slate-100 p-1 sm:w-fit" onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const at = Math.max(0, tabIds.indexOf(active));
      const next = event.key === "Home" ? tabIds[0] : event.key === "End" ? tabIds[tabIds.length - 1] : tabIds[(at + (event.key === "ArrowRight" ? tabIds.length - 1 : 1)) % tabIds.length];
      select(next); document.getElementById(`attribution-tab-${next}`)?.focus();
    }}>
      {([{ id: "builder", label: dt("إنشاء رابط"), Icon: Link2 }, { id: "links", label: dt("الروابط المحفوظة والأداء"), Icon: ChartNoAxesCombined }, ...(canReconcile ? [{ id: "meta", label: dt("مطابقة منصات الإعلان"), Icon: Scale }] : [])]).map(({ id, label, Icon }) => <button key={id} type="button" role="tab" id={`attribution-tab-${id}`} aria-selected={active === id} aria-controls={id} tabIndex={active === id ? 0 : -1} onClick={() => select(id)} className={`flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition sm:flex-none ${active === id ? "bg-white text-slate-950 shadow-sm" : "text-slate-600 hover:text-slate-950"}`}><Icon className="h-4 w-4 shrink-0" />{label}</button>)}
    </div>
    <section id="builder" role="tabpanel" aria-labelledby="attribution-tab-builder" hidden={active !== "builder"} className="min-w-0"><TrackingLinkBuilder /></section>
    <section id="links" role="tabpanel" aria-labelledby="attribution-tab-links" hidden={active !== "links"} className="min-w-0">{linksVisited ? <CampaignLinksPanel canExport={canExport} /> : null}</section>
    {canReconcile ? <section id="meta" role="tabpanel" aria-labelledby="attribution-tab-meta" hidden={active !== "meta"} className="min-w-0">{metaVisited ? <div className="space-y-5"><MetaAdAccountsPanel canManage={canManageConnections} onSynced={() => setSyncedAt(Date.now())} /><ReconciliationTab key={syncedAt} period="week" dateFrom="" dateTo="" /></div> : null}</section> : null}
  </div>;
}
