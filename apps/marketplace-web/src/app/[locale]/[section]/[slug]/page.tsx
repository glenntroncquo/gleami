import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BlogArticle } from "@/components/Blog";
import { JsonLd } from "@/components/seo/JsonLd";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { blogPosts } from "@/data/blog";
import {
  blogPostKeyFromSlug,
  blogPostSlugs,
  isLocale,
  localeConfig,
  locales,
  type BlogPostKey,
  type Locale,
  type RouteDescriptor,
} from "@/lib/i18n";
import { absoluteUrl, createPageMetadata, SITE_ORIGIN } from "@/lib/seo";
import { breadcrumbJsonLd } from "@/lib/structured-data";

type Props = PageProps<"/[locale]/[section]/[slug]">;

function resolvePost(
  locale: Locale,
  section: string,
  slug: string,
): BlogPostKey | null {
  if (section !== localeConfig[locale].paths.blog) return null;
  return blogPostKeyFromSlug(locale, slug);
}

export function generateStaticParams() {
  return locales.flatMap((locale) =>
    (Object.keys(blogPostSlugs) as BlogPostKey[]).map((post) => ({
      locale,
      section: localeConfig[locale].paths.blog,
      slug: blogPostSlugs[post][locale],
    })),
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: value, section, slug } = await params;
  if (!isLocale(value)) return {};
  const postKey = resolvePost(value, section, slug);
  if (!postKey) return { robots: { index: false, follow: false } };
  const language = localeConfig[value].language;
  const post = blogPosts[postKey][language];
  const metadata = createPageMetadata({
    locale: value,
    route: { kind: "blog-post", post: postKey },
    title: `${post.title} | Gleami`,
    description: post.description,
    type: "article",
  });
  return {
    ...metadata,
    openGraph: {
      ...metadata.openGraph,
      type: "article",
      publishedTime: post.publishedAt,
      modifiedTime: post.updatedAt,
    },
  };
}

export default async function LocalizedContentPage({ params }: Props) {
  const { locale: value, section, slug } = await params;
  if (!isLocale(value)) notFound();
  const locale: Locale = value;
  const postKey = resolvePost(locale, section, slug);
  if (!postKey) notFound();
  const language = localeConfig[locale].language;
  const route: RouteDescriptor = {
    kind: "blog-post",
    post: postKey,
  };
  const post = blogPosts[postKey][language];
  const url = absoluteUrl(
    `/${locale}/${localeConfig[locale].paths.blog}/${blogPostSlugs[postKey][locale]}`,
  );
  const articleJsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: post.title,
    description: post.description,
    datePublished: post.publishedAt,
    dateModified: post.updatedAt,
    inLanguage: localeConfig[locale].hreflang,
    mainEntityOfPage: url,
    author: { "@id": `${SITE_ORIGIN}/#organization` },
    publisher: { "@id": `${SITE_ORIGIN}/#organization` },
  };

  return (
    <>
      <JsonLd
        data={[
          breadcrumbJsonLd(locale, [
            { name: "Gleami", route: { kind: "home" } },
            { name: "Blog", route: { kind: "blog" } },
            { name: post.title, route },
          ]),
          articleJsonLd,
        ]}
      />
      <SiteHeader locale={locale} route={route} mode="marketplace" />
      <main id="main">
        <BlogArticle locale={locale} post={post} />
      </main>
      <SiteFooter locale={locale} route={route} />
    </>
  );
}
