import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import MinbarMessages from "@/components/minbar/MinbarMessages";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "SignInPage" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function NoIndexLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <MinbarMessages locale={locale} namespaces={["SignInPage", "SignInDialog", "CompleteProfile"]}>{children}</MinbarMessages>;
}
