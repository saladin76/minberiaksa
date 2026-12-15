import { buildManagedPageMetadata } from "@/lib/content-editor/page-seo";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { slugFor } from "@/lib/minbar/routes";
import { getCategoryPageByTemplate } from "@/lib/minbar/category-page";
import MinbarMessages from "@/components/minbar/MinbarMessages";
import ZakatPage from "@/components/minbar/zakat/ZakatPage";
import PageBanners from "@/components/minbar/banners/PageBanners";
import { jsonLdString } from "@/lib/seo/json-ld";

interface Props {
  params: Promise<{ locale: string }>;
}

/** The page's own namespaces, on top of the shell bundle. */
const NAMESPACES = ["zakat", "homepage", "quran", "CampaignsPage"] as const;

/** Campaign figures change on donation, not per request. */
export const revalidate = 60;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "zakat" });
  return buildManagedPageMetadata("zakat", locale, {
    title: t("heroTitle"),
    description: t("whyText"),
    path: `/${slugFor("zakat", locale)}`,
  });
}

/**
 * Zakat  ported from `Minbar/الزكاة.dc.html`.
 *
 * `PRODUCTION_SEO_CONTRACT.md` allows `FAQPage` structured data only where real
 * questions are actually displayed. They are here, so it is emitted; the answers
 * are the reviewed ones from the translated `zakat` bundle.
 */
export default async function Zakat({ params }: Props) {
  const { locale } = await params;
  const [t, category] = await Promise.all([
    getTranslations({ locale, namespace: "zakat" }),
    /* The zakat category, when the dashboard has bound one to this page: its
       campaigns, amounts, figures, cards and achievements join the page. */
    getCategoryPageByTemplate("zakat", locale),
  ]);

  const faqIds = ["hawl", "metal", "salary", "jewelry", "early", "channels"] as const;
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqIds.map((id) => ({
      "@type": "Question",
      name: t(`faq_${id}_q`),
      acceptedAnswer: { "@type": "Answer", text: t(`faq_${id}_a`) },
    })),
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(faqSchema) }} />
      <MinbarMessages locale={locale} namespaces={NAMESPACES}>
        <PageBanners locale={locale} page="zakat" slot="top" />
        <ZakatPage category={category} />
        <PageBanners locale={locale} page="zakat" slot="bottom" />
      </MinbarMessages>
    </>
  );
}
