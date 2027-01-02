import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ClientLoginPage } from "@/components/auth/ClientLoginPage";
import { loginCopy } from "@/components/auth/login-copy";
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

type ResolvedPage =
  | { kind: "blog-post"; post: BlogPostKey }
  | { kind: "login-clients" };

function resolvePage(
  locale: Locale,
  section: string,
  slug: string,
): ResolvedPage | null {
  const paths = localeConfig[locale].paths;
  if (section === paths.login && slug === paths.loginClients) {
    return { kind: "login-clients" };
  }
  if (section === paths.blog) {
    const post = blogPostKeyFromSlug(locale, slug);
    return post ? { kind: "blog-post", post } : null;
  }
  return null;
}

export function generateStaticParams() {
  return locales.flatMap((locale) => [
    {
      locale,
      section: localeConfig[locale].paths.login,
      slug: localeConfig[locale].paths.loginClients,
    },
    ...(Object.keys(blogPostSlugs) as BlogPostKey[]).map((post) => ({
      locale,
      section: localeConfig[locale].paths.blog,
      slug: blogPostSlugs[post][locale],
    })),
  ]);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: value, section, slug } = await params;
  if (!isLocale(value)) return {};
  const resolved = resolvePage(value, section, slug);
  if (!resolved) return { robots: { index: false, follow: false } };

  if (resolved.kind === "login-clients") {
    const login = loginCopy(value);
    return {
      ...createPageMetadata({
        locale: value,
        route: { kind: "login-clients" },
        title: `${login.clientsTitle} | Gleami`,
        description: login.clientsBody,
      }),
      robots: { index: false, follow: false },
    };
  }

  const language = localeConfig[value].language;
  const post = blogPosts[resolved.post][language];
  const metadata = createPageMetadata({
    locale: value,
    route: { kind: "blog-post", post: resolved.post },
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
  const resolved = resolvePage(locale, section, slug);
  if (!resolved) notFound();

  if (resolved.kind === "login-clients") {
    return (
      <main id="main">
        <ClientLoginPage locale={locale} />
      </main>
    );
  }

  const language = localeConfig[locale].language;
  const route: RouteDescriptor = {
    kind: "blog-post",
    post: resolved.post,
  };
  const post = blogPosts[resolved.post][language];
  const url = absoluteUrl(
    `/${locale}/${localeConfig[locale].paths.blog}/${blogPostSlugs[resolved.post][locale]}`,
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
