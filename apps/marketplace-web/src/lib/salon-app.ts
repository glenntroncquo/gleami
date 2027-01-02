import { localeConfig, type Locale } from "@/lib/i18n";

/** Production salon dashboard (apps/salon-web). From NEXT_PUBLIC_APP_URL. */
export function salonAppOrigin(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "https://app.gleami.eu").replace(
    /\/$/,
    "",
  );
}

/**
 * Login page for salon owners / staff.
 * salon-web locales are en | nl | fr | pt; map marketplace language accordingly.
 */
export function salonAppLoginUrl(locale: Locale): string {
  const language = localeConfig[locale].language;
  const salonLocale = language === "de" ? "en" : language;
  return `${salonAppOrigin()}/${salonLocale}/login`;
}
