import { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import IntlProviderClient from "../IntlProviderClient";
import { LEGACY_NAMESPACES, SHELL_NAMESPACES, pickNamespaces } from "@/i18n/locale-messages";
import { isValidLocale } from "@/lib/locales";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Navbar" });
  return { title: t("profile"), robots: { index: false, follow: false } };
}

export default async function NoIndexLayout({ children, params }: { children: React.ReactNode; params: Promise<{locale: string}> }) {
  const { locale: requested } = await params;
  const locale = isValidLocale(requested) ? requested : "ar";
  // Keep account-only copy out of every public page's message payload.
  const cardCopy = (await import(`@/i18n/profile-card-update/${locale}.json`)).default;
  // "ramadan" is needed here too: the donations/subscriptions tabs label a Ramadan
  // recurring plan via useTranslations("ramadan").t("title") (app/[locale]/profile/page.tsx).
  // Without it in this page's namespace list, next-intl has no messages for that
  // namespace on this route and renders the raw key "ramadan.title" (2026-12-12 fix).
  return <IntlProviderClient locale={locale} messages={{...pickNamespaces(locale, [...SHELL_NAMESPACES, ...LEGACY_NAMESPACES, "cart", "account", "transferReceipt", "ramadan"]), ProfileCardUpdate: cardCopy}}><Suspense>{children}</Suspense></IntlProviderClient>;
}
