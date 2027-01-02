import { localeConfig, type Locale } from "@/lib/i18n";

/**
 * Production salon-web host (apps/salon-web).
 * Source of truth in-repo: BusinessLanding CTAs use https://pro.gleami.eu
 * (README/NEXT_PUBLIC_APP_URL still mention app.gleami.eu, which is not live).
 */
export const SALON_APP_ORIGIN = "https://pro.gleami.eu";

/** Map marketplace locale → salon-web login locale (en | nl | fr | pt). */
export function salonLoginUrl(locale: Locale): string {
  const language = localeConfig[locale].language;
  const salonLocale = language === "fr" ? "fr" : language === "nl" ? "nl" : "en";
  return `${SALON_APP_ORIGIN}/${salonLocale}/login`;
}
