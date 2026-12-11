import type { ReactNode } from "react";
import MinbarMessages from "@/components/minbar/MinbarMessages";
import { LEGACY_NAMESPACES } from "@/i18n/locale-messages";
import { publicRamadanSettings } from "@/lib/minbar/ramadan-settings-service";

export default async function LegacyLayout({ params, children }: { params: Promise<{ locale: string }>; children: ReactNode }) {
  const { locale } = await params;
  // The Ramadan banner on this page's hero (lib/minbar/ramadan-settings.ts →
  // campaignsBanner) needs the "ramadan" namespace, not part of the legacy
  // bundle  only ship it when the dashboard switch could actually show it.
  const ramadan = await publicRamadanSettings().catch(() => null);
  const needsRamadan = Boolean(ramadan?.enabled && ramadan.campaignsBanner);
  return <MinbarMessages locale={locale} namespaces={needsRamadan ? [...LEGACY_NAMESPACES, "ramadan"] : LEGACY_NAMESPACES}>{children}</MinbarMessages>;
}
