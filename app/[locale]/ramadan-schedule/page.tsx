import type { Metadata } from "next";
import { buildManagedPageMetadata } from "@/lib/content-editor/page-seo";
import { SLUGS } from "@/lib/minbar/routes";
import { notFound } from "next/navigation";
import { getServerSession } from "next-auth";
import { getTranslations } from "next-intl/server";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { listProjects } from "@/lib/minbar/projects";
import { publicRamadanSettings } from "@/lib/minbar/ramadan-settings-service";
import MinbarMessages from "@/components/minbar/MinbarMessages";
import RamadanPage from "@/components/minbar/ramadan/RamadanPage";

interface Props { params: Promise<{ locale: string }> }
const NAMESPACES = ["ramadan", "cart", "DonationDialog"] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "ramadan" });
  const settings = await publicRamadanSettings();
  const robots = settings.enabled ? undefined : { index: false, follow: false };
  const meta = await buildManagedPageMetadata("ramadanSchedule", locale, { title: t("metaTitle"), description: t("metaDescription"), path: `/${SLUGS.ramadanSchedule}` });
  return robots ? { ...meta, robots } : meta;
}

/**
 * The recurring-donation-plan wizard (phase 2c), at its own canonical route
 * (`miaPath("ramadanSchedule", locale)`, a locale-native alternate slug per
 * `LOCALIZED_SLUGS` in `lib/minbar/routes.ts`). Hidden until the dashboard
 * switches the service on; before that only admins see it, to test with real
 * cards. Plans are created by /api/ramadan/plans.
 *
 * 2026-12: this file used to re-export `app/[locale]/ramadan/page.tsx`, which
 * served this same wizard at the bare `/ramadan` slug. That slug now serves the
 * new "رمضان" landing page instead (matching the PDF handoff), so the wizard's
 * real implementation lives here now  this is the only place it is rendered.
 */
export default async function RamadanSchedule({ params }: Props) {
  const { locale } = await params;
  const [settings, session] = await Promise.all([publicRamadanSettings(), getServerSession(authOptions)]);
  const admin = (session?.user as { role?: string } | undefined)?.role === "ADMIN";
  if (!settings.enabled && !admin) notFound();
  // This page names its projects, and the team writes some of them for it alone.
  const published = await listProjects(locale, undefined, { includeUnlisted: true });
  const byId = new Map(published.map((p) => [p.id.toLowerCase(), p]));
  const projects = settings.projectIds.map((id) => byId.get(id.toLowerCase())).filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map((p) => ({ id: p.id, title: p.title, note: (p.text || "").slice(0, 90) }));
  return (
    <MinbarMessages locale={locale} namespaces={NAMESPACES}>
      <RamadanPage locale={locale} signedIn={Boolean(session?.user?.id)} preview={!settings.enabled}
        /* `byCurrency` carries the daily amounts an admin set for a given
           currency. The dashboard has always saved them and the schema has
           always validated them, but this page never passed them on, so every
           visitor got the USD list run through the day's exchange rate: a
           Turkish donor was offered 1,030, 2,574, 3,861, 5,148, 10,295 and
           15,443 lira a day. */
        settings={{ amounts: settings.amounts, byCurrency: settings.byCurrency, doubleLast10: settings.doubleLast10, startDate: settings.startDate, hijriYear: settings.hijriYear, startConfirmed: settings.startConfirmed }}
        projects={projects} />
    </MinbarMessages>
  );
}
