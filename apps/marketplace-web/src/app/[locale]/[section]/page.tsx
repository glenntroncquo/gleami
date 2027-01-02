import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { LoginChooser } from "@/components/auth/LoginChooser";
import { loginCopy } from "@/components/auth/login-copy";
import { BlogIndex } from "@/components/Blog";
import { BusinessLanding } from "@/components/business/BusinessLanding";
import { JsonLd } from "@/components/seo/JsonLd";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { getCopy } from "@/lib/copy";
import {
  isLocale,
  legacyBusinessRedirect,
  localeConfig,
  locales,
  type Locale,
  type RouteDescriptor,
} from "@/lib/i18n";
import {
  BUSINESS_SOCIAL_IMAGE,
  businessSocialCopy,
  createPageMetadata,
} from "@/lib/seo";
import { breadcrumbJsonLd } from "@/lib/structured-data";

type Props = PageProps<"/[locale]/[section]">;

type SectionKind = "business" | "blog" | "login";

function sectionKind(locale: Locale, section: string): SectionKind | null {
  const paths = localeConfig[locale].paths;
  if (section === paths.business) return "business";
  if (section === paths.blog) return "blog";
  if (section === paths.login) return "login";
  return null;
}

function routeForSection(kind: SectionKind): RouteDescriptor {
  if (kind === "business") return { kind: "business" };
  if (kind === "login") return { kind: "login" };
  return { kind: "blog" };
}

export function generateStaticParams() {
  return locales.flatMap((locale) => [
    { locale, section: localeConfig[locale].paths.business },
    { locale, section: localeConfig[locale].paths.blog },
    { locale, section: localeConfig[locale].paths.login },
  ]);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: value, section } = await params;
  if (!isLocale(value)) return {};
  const kind = sectionKind(value, section);
  if (!kind) return { robots: { index: false, follow: false } };
  const copy = getCopy(value);
  const route = routeForSection(kind);

  if (kind === "login") {
    const login = loginCopy(value);
    return {
      ...createPageMetadata({
        locale: value,
        route,
        title: `${login.chooserTitle} | Gleami`,
        description: login.customersSubtitle,
      }),
      robots: { index: false, follow: false },
    };
  }

  if (kind === "business") {
    const dutch = localeConfig[value].language === "nl";
    return createPageMetadata({
      locale: value,
      route,
      title: `${copy.business.title} ${copy.business.mutedTitle} | Gleami`,
      description: copy.business.description,
      ...(dutch
        ? {
            socialTitle: businessSocialCopy.title,
            socialDescription: businessSocialCopy.description,
            image: BUSINESS_SOCIAL_IMAGE,
          }
        : {}),
    });
  }

  const language = localeConfig[value].language;
  const title = "Blog | Gleami";
  const description =
    language === "fr"
      ? "Gleami est une plateforme en ligne et un système de gestion tout-en-un pour coiffeurs, barbiers, instituts d’ongles et salons de beauté."
      : language === "de"
        ? "Gleami ist eine Online-Plattform und ein All-in-one-System für Friseure, Barbiere, Nagelstudios und Kosmetiksalons."
        : language === "en"
          ? "Gleami is an online platform and an all-in-one management system for hairdressers, barbers, nail studios and beauty salons."
          : "Gleami is een online platform en alles-in-één-beheersysteem voor kappers, barbers, nagelstudio’s en schoonheidssalons.";
  return createPageMetadata({
    locale: value,
    route,
    title,
    description,
  });
}

export default async function LocalizedSectionPage({ params }: Props) {
  const { locale: value, section } = await params;
  if (!isLocale(value)) notFound();
  const locale: Locale = value;
  const legacy = legacyBusinessRedirect(locale, section);
  if (legacy) permanentRedirect(legacy);
  const kind = sectionKind(locale, section);
  if (!kind) notFound();
  const route = routeForSection(kind);

  if (kind === "login") {
    return (
      <main id="main">
        <LoginChooser locale={locale} />
      </main>
    );
  }

  const copy = getCopy(locale);
  const title = kind === "business" ? copy.nav.business : "Blog";

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd(locale, [
          { name: "Gleami", route: { kind: "home" } },
          { name: title, route },
        ])}
      />
      <SiteHeader
        locale={locale}
        route={route}
        mode={kind === "business" ? "business" : "marketplace"}
      />
      <main id="main">
        {kind === "business" ? (
          <BusinessLanding locale={locale} />
        ) : (
          <BlogIndex locale={locale} />
        )}
      </main>
      <SiteFooter locale={locale} route={route} />
    </>
  );
}
