"use client";
import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { dashDir, dt } from "@/lib/dashboard/i18n";
import EmergencySwitch from "./EmergencySwitch";
import ChannelSwitches from "./ChannelSwitches";
import DonationGuardPanel from "./DonationGuardPanel";
import BlockedDonors from "./BlockedDonors";
import SiteSecurityManager from "./SiteSecurityManager";

/**
 * The security console.
 *
 * What was here before was three unrelated panels stacked down one page: the
 * emergency switch, a form for IP rules, and a visit log. Everything added
 * since — the donation guard, the channel switches, blocked donors — would
 * have made that scroll longer and no clearer, and the guard in particular had
 * no screen at all, so the only way to turn enforcement on was a database write.
 *
 * So: the emergency switch stays pinned above everything, because it is the
 * break-glass control and must never be a tab away. Under it, a strip of the
 * three facts worth knowing before you touch anything — is the guard allowed to
 * act, is any channel closed, is anyone blocked — each one a way into the tab
 * that owns it. Then the tabs, ordered by how often they are reached for.
 *
 * The strip reads its own summary rather than lifting state out of the panels:
 * three small admin requests on open, in exchange for every panel staying a
 * self-contained thing that reloads itself after it changes something.
 */

type Tab = "switches" | "guard" | "blocked" | "access";

type Summary = {
  guardMode: "OFF" | "MONITOR" | "ENFORCE" | null;
  closedChannels: number | null;
  blockedDonors: number | null;
};

export default function SecurityConsole() {
  const [tab, setTab] = useState<Tab>("switches");
  const [summary, setSummary] = useState<Summary>({ guardMode: null, closedChannels: null, blockedDonors: null });

  const loadSummary = useCallback(async () => {
    const [guard, switches, blocks] = await Promise.all([
      axios.get("/api/admin/site-security/donation-guard", { timeout: 20000 }).catch(() => null),
      axios.get("/api/admin/site-security/feature-switches", { timeout: 15000 }).catch(() => null),
      axios.get("/api/admin/site-security/donor-block", { timeout: 15000 }).catch(() => null),
    ]);
    setSummary({
      guardMode: guard?.data?.settings?.mode ?? null,
      closedChannels: switches
        ? Object.values(switches.data as Record<string, { enabled?: boolean }>).filter((s) => s?.enabled === false).length
        : null,
      blockedDonors: blocks ? ((blocks.data?.rows as unknown[]) ?? []).length : null,
    });
  }, []);
  useEffect(() => { void loadSummary(); }, [loadSummary]);

  /* A panel that changed something refreshes the strip, so the numbers above do
     not quietly disagree with the screen the admin is looking at. */
  const refresh = () => { void loadSummary(); };

  const guardTone =
    summary.guardMode === "ENFORCE" ? "border-emerald-300 bg-emerald-50 text-emerald-900"
    : summary.guardMode === null ? "border-slate-200 bg-white text-slate-500"
    : "border-amber-300 bg-amber-50 text-amber-900";

  const tiles: Array<{ tab: Tab; label: string; value: string; tone: string }> = [
    {
      tab: "guard",
      label: dt("حارس التبرعات"),
      value:
        summary.guardMode === "ENFORCE" ? dt("يحمي")
        : summary.guardMode === "MONITOR" ? dt("يراقب فقط — لا يرفض")
        : summary.guardMode === "OFF" ? dt("متوقف")
        : "…",
      tone: guardTone,
    },
    {
      tab: "switches",
      label: dt("قنوات التبرع"),
      value:
        summary.closedChannels === null ? "…"
        : summary.closedChannels === 0 ? dt("كلها شغّالة")
        : dt("{0} موقوفة", [String(summary.closedChannels)]),
      tone: summary.closedChannels ? "border-amber-300 bg-amber-50 text-amber-900" : "border-slate-200 bg-white text-slate-700",
    },
    {
      tab: "blocked",
      label: dt("متبرعون محظورون"),
      value:
        summary.blockedDonors === null ? "…"
        : summary.blockedDonors === 0 ? dt("لا أحد")
        : String(summary.blockedDonors),
      tone: summary.blockedDonors ? "border-red-300 bg-red-50 text-red-900" : "border-slate-200 bg-white text-slate-700",
    },
  ];

  return (
    <div dir={dashDir()} className="space-y-5">
      <EmergencySwitch />

      <div className="grid gap-3 sm:grid-cols-3">
        {tiles.map((tile) => (
          <button
            key={tile.tab}
            type="button"
            onClick={() => setTab(tile.tab)}
            className={`rounded-xl border p-3 text-start transition hover:ring-2 hover:ring-slate-900/10 ${tile.tone}`}
          >
            <span className="block text-xs opacity-80">{tile.label}</span>
            <span className="mt-0.5 block text-sm font-bold">{tile.value}</span>
          </button>
        ))}
      </div>

      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
        <TabsList className="h-auto flex-wrap gap-1">
          <TabsTrigger value="switches">{dt("قنوات التبرع")}</TabsTrigger>
          <TabsTrigger value="guard">{dt("حارس التبرعات")}</TabsTrigger>
          <TabsTrigger value="blocked">{dt("المحظورون")}</TabsTrigger>
          <TabsTrigger value="access">{dt("قواعد الوصول والسجل")}</TabsTrigger>
        </TabsList>

        <TabsContent value="switches" className="mt-4">
          <ChannelSwitches onChanged={refresh} />
        </TabsContent>
        <TabsContent value="guard" className="mt-4">
          <DonationGuardPanel onChanged={refresh} />
        </TabsContent>
        <TabsContent value="blocked" className="mt-4">
          <BlockedDonors onChanged={refresh} />
        </TabsContent>
        <TabsContent value="access" className="mt-4">
          <SiteSecurityManager />
        </TabsContent>
      </Tabs>
    </div>
  );
}
