import { buildManagedPageMetadata } from "@/lib/content-editor/page-seo";
import type { Metadata } from "next";
import { LOCALE_SEO } from "@/lib/seo";
import type { Locale } from "@/lib/seo";
import CampaignsPageContent from "../_components/CampaignsPageContent";
import {
  getInitialCampaignsForPage,
  getCategoriesForPage,
} from "@/lib/server/public-data";
import { publicRamadanSettings } from "@/lib/minbar/ramadan-settings-service";
import { RamadanHomeBanner } from "@/components/minbar/ramadan/RamadanHome";
import { withLatn } from "@/lib/i18n/latn";

interface Props {
  params: Promise<{ locale: string }>;
}

export const revalidate = 60; // cache initial HTML for 60s

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const seo = LOCALE_SEO[locale as Locale] ?? LOCALE_SEO.en;
  return buildManagedPageMetadata("legacyCampaigns", locale, {
    title: seo.campaigns.title,
    description: seo.campaigns.description,
    path: "/campaigns",
    keywords: seo.keywords,
  });
}

export default async function CampaignsPage({ params }: Props) {
  const { locale } = await params;
  const [initial, categories, ramadan] = await Promise.all([
    getInitialCampaignsForPage(locale),
    getCategoriesForPage(locale),
    publicRamadanSettings().catch(() => null),
  ]);
  // Ramadan scheduling banner on this page's hero: its own dashboard switch
  // (lib/minbar/ramadan-settings.ts  campaignsBanner), gated on the service
  // itself being switched on, same as the homepage banner.
  const showRamadanBanner = Boolean(ramadan?.enabled && ramadan.campaignsBanner);
  const ramadanBanner = showRamadanBanner && ramadan ? (() => {
    const [y, m, d] = ramadan.startDate.split("-").map(Number), start = Date.UTC(y, m - 1, d);
    const today = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Istanbul" }));
    const daysLeft = Math.ceil((start - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000);
    return (
      <RamadanHomeBanner
        locale={locale}
        hijriYear={ramadan.hijriYear}
        daysLeft={daysLeft}
        startDate={ramadan.startDate}
        startLabel={new Intl.DateTimeFormat(withLatn(locale), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(start))}
      />
    );
  })() : null;
  return (
    <>
      {ramadanBanner}
      <CampaignsPageContent
        initialCampaigns={initial.items}
        initialCursor={initial.nextCursor}
        initialHasMore={initial.hasMore}
        initialTotal={initial.total}
        initialCategories={categories}
      />
    </>
  );
}
