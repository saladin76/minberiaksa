import { applyEditorialSeo,readPublicEditorialSeo } from '@/lib/content-editor/public-seo';
import { EditorialFaq } from '@/components/content/EditorialFaq';
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { buildLocalizedAlternates, buildPageMetadata, SITE_URL } from "@/lib/seo";
import { messagesFor } from "@/i18n/locale-messages";
import { getArticle } from "@/lib/minbar/posts";
import MinbarMessages from "@/components/minbar/MinbarMessages";
import ArticleDetail from "@/components/minbar/blog/ArticleDetail";
import { ctaKeyFor } from "@/lib/minbar/blog-cta";
import PageBanners from "@/components/minbar/banners/PageBanners";
import { jsonLdString } from "@/lib/seo/json-ld";

interface Props {
  params: Promise<{ locale: string; postId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

/** The page's own namespaces, on top of the shell bundle. */
const NAMESPACES = ["blog", "homepage"] as const;

/** Articles change when an editor publishes, not per request. */
export const revalidate = 60;

async function generateBaseMetadata({ params }: Props): Promise<Metadata> {
  const { locale, postId } = await params;
  const article = await getArticle(decodeURIComponent(postId), locale);

  if (!article) {
    const system = (messagesFor(locale).system ?? {}) as Record<string, string>;
    return {
      title: system.notFoundTitleFull,
      robots: { index: false, follow: false },
    };
  }

  const alternates = buildLocalizedAlternates({
    basePath: "/blog",
    baseSlug: article.baseSlug,
    translations: article.localizations.map(({ locale: loc, slug }) => ({
      locale: loc,
      slug,
    })),
    fallback: article.id,
    currentLocale: locale,
    availableLocales: article.availableLocales,
  });

  return buildPageMetadata(locale, {
    title: article.seoTitle || article.title,
    description: (article.seoDescription || article.excerpt),
    path: `/blog/${encodeURIComponent(article.slug)}`,
    image: article.cover ?? undefined,
    imageAlt: article.imageAlt,
    keywords: article.seoKeywords,
    type: "article",
    alternates,
    robots: article.isLocalized
      ? { index: true, follow: true }
      : { index: false, follow: true },
  });
}

/**
 * One article  ported from `Minbar/تفاصيل المقال.dc.html`.
 *
 * The article resolves by locale slug, base slug, or id, so links minted before
 * an editor set a per-locale slug keep working. An unpublished or unknown
 * article is a real 404 rather than an empty article shell  a soft 404 is what
 * `PRODUCTION_SEO_CONTRACT.md` forbids.
 */
export default async function Article({ params, searchParams }: Props) {
  const { locale, postId } = await params;
  const article = await getArticle(decodeURIComponent(postId), locale);
  if (!article) notFound();
  if (decodeURIComponent(postId) !== article.slug) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(await searchParams || {})) {
      if (Array.isArray(value)) value.forEach((item) => query.append(key, item));
      else if (value !== undefined) query.set(key, value);
    }
    permanentRedirect(`/${locale}/blog/${encodeURIComponent(article.slug)}${query.size ? "?" + query.toString() : ""}`);
  }

  const ctaKey = ctaKeyFor(article.category?.slug, article.category?.name);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.seoTitle || article.title,
    description: article.seoDescription || article.excerpt,
    inLanguage: locale,
    datePublished: article.createdAt,
    dateModified: article.updatedAt,
    mainEntityOfPage: `${SITE_URL}/${locale}/blog/${encodeURIComponent(article.slug)}`,
    ...(article.cover ? { image: [article.cover] } : {}),
    author: { "@type": "Organization", name: "Minbar Al Aqsa" },
    publisher: { "@type": "NGO", name: "Minbar Al Aqsa" },
  };

  return (
    <MinbarMessages locale={locale} namespaces={NAMESPACES}>
        <PageBanners locale={locale} page="article" slot="top" />
      <script
        type="application/ld+json"
        // JSON-LD has no other insertion point than dangerouslySetInnerHTML.
        dangerouslySetInnerHTML={{ __html: jsonLdString(jsonLd) }}
      />
      <ArticleDetail article={article} ctaKey={ctaKey} />
      <EditorialFaq kind="blog" contentKey={article.id} locale={locale}/>
      <PageBanners locale={locale} page="article" slot="bottom" />
    </MinbarMessages>
  );
}

export async function generateMetadata(args:Props):Promise<Metadata>{const {postId,locale}=await args.params;const [base,extra]=await Promise.all([generateBaseMetadata(args),readPublicEditorialSeo('blog',decodeURIComponent(postId),locale)]);return applyEditorialSeo(base,extra);}
