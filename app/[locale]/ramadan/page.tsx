import type { Metadata } from "next";
import { buildManagedPageMetadata } from "@/lib/content-editor/page-seo";
import { notFound } from "next/navigation";
import { getServerSession } from "next-auth";
import { getTranslations } from "next-intl/server";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { ORG } from "@/lib/minbar/org";
import { listProjects } from "@/lib/minbar/projects";
import { publicRamadanSettings } from "@/lib/minbar/ramadan-settings-service";
import { publicRamadanLandingSettings } from "@/lib/minbar/ramadan-landing-settings-service";
import { defaultDoorMapping } from "@/lib/minbar/ramadan-landing-settings";
import type { RamadanLandingProject } from "@/components/minbar/ramadan/RamadanLandingPage";
import MinbarMessages from "@/components/minbar/MinbarMessages";
import RamadanLandingPage from "@/components/minbar/ramadan/RamadanLandingPage";

interface Props { params: Promise<{ locale: string }> }
const NAMESPACES = ["ramadanLanding", "common"] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "ramadanLanding" });
  const landing = await publicRamadanLandingSettings();
  const robots = landing.enabled ? undefined : { index: false, follow: false };
  const meta = await buildManagedPageMetadata("ramadanLanding", locale, { title: t("metaTitle"), description: t("metaDescription"), path: "/ramadan" });
  return robots ? { ...meta, robots } : meta;
}

/**
 * The new public "رمضان" landing page (2026-12 PDF handoff), now the real
 * content of the bare `/ramadan` slug  the recurring-plan wizard that used to
 * live here moved to its own route (`miaPath("ramadanSchedule", locale)`,
 * `app/[locale]/ramadan-schedule/page.tsx`) when this page was built.
 *
 * Reuses the wizard's own `publicRamadanSettings()` for the one thing both
 * Ramadan surfaces must agree on  which civil date is 1 Ramadan this year
 * rather than keeping a second copy of that date. Its own settings (doors,
 * featured projects, quick-donate amounts, Zakat al-Fitr default, last year's
 * figures) are a separate document (`ramadan-landing-settings-service.ts`),
 * since this is otherwise a different page with a different owner story.
 */
export default async function Ramadan({ params }: Props) {
  const { locale } = await params;
  const [calendar, landing, session] = await Promise.all([publicRamadanSettings(), publicRamadanLandingSettings(), getServerSession(authOptions)]);
  const admin = (session?.user as { role?: string } | undefined)?.role === "ADMIN";
  if (!landing.enabled && !admin) notFound();

  // This page names its projects, and the team writes some of them for it alone.
  const published = await listProjects(locale, undefined, { includeUnlisted: true });
  const byId = new Map(published.map((p) => [p.id.toLowerCase(), p]));
  const projects: RamadanLandingProject[] = landing.projects
    /* `slug`, not `id`, is what a basket row carries: checkout resolves a row
       with `bySlug.get(item.projectId)` and silently drops any row it cannot
       match, so an id here would take the donor's money and lose the line. */
    .map((link) => { const p = byId.get(link.projectId.toLowerCase()); return p ? { id: p.id, slug: p.slug, title: p.title, note: (p.text || "").slice(0, 110), region: link.region, group: link.group ?? "", image: p.image, ...(p.coverFallbacks ? { coverFallbacks: p.coverFallbacks } : {}), raised: p.raised, goal: p.goal, defaultDonationAmountUSD: p.defaultDonationAmountUSD, suggestedAmounts: p.suggestedAmounts, suggestedAmountsByCurrency: p.suggestedAmountsByCurrency } : null; })
    .filter((p): p is RamadanLandingProject => Boolean(p));

  // A door may point at a project that is no longer published; fall back to the
  // team's professional default mapping for just that door rather than leaving
  // the page with empty doors the team never meant to clear.
  const byProjectId = new Map(projects.map((p) => [p.id, p]));
  const fallback = defaultDoorMapping(landing.projects).reduce((map, door) => { map.set(door.day, door.projectId); return map; }, new Map<number, string | null>());
  const doors = landing.doors.map((door) => {
    const direct = door.projectId ? byProjectId.get(door.projectId) ?? null : null;
    const project = direct ?? (door.projectId ? null : (() => { const id = fallback.get(door.day); return id ? byProjectId.get(id) ?? null : null; })());
    return { day: door.day, project };
  });

  return (
    <MinbarMessages locale={locale} namespaces={NAMESPACES}>
      <RamadanLandingPage
        locale={locale}
        hijriYear={calendar.hijriYear}
        startDate={calendar.startDate}
        quickAmounts={landing.quickAmounts}
        quickAmountsByCurrency={landing.quickAmountsByCurrency}
        zakatFitrPerPerson={landing.zakatFitrPerPerson}
        zakatFitrByCurrency={landing.zakatFitrByCurrency}
        doors={doors}
        projects={projects}
        lastYear={landing.lastYear}
        whatsappNumber={ORG.whatsapp}
      />
    </MinbarMessages>
  );
}
