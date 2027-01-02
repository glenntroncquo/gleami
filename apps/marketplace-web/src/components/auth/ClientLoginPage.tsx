"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AuthDialog, profileReady } from "@/components/auth/AuthDialog";
import { useMarketplaceUser } from "@/components/consumer-home/useMarketplaceUser";
import { routeFor, type Locale } from "@/lib/i18n";
import { salonLoginUrl } from "@/lib/salon-app";

type ClientLoginPageProps = {
  locale: Locale;
};

export function ClientLoginPage({ locale }: ClientLoginPageProps) {
  const router = useRouter();
  const { user, loading } = useMarketplaceUser();
  const chooserHref = routeFor(locale, { kind: "login" });
  const accountHref = routeFor(locale, { kind: "account" });

  useEffect(() => {
    if (!loading && profileReady(user)) {
      router.replace(accountHref);
    }
  }, [loading, user, router, accountHref]);

  return (
    <AuthDialog
      locale={locale}
      open
      purpose="account"
      variant="page"
      backHref={chooserHref}
      professionalsHref={salonLoginUrl(locale)}
      onClose={() => router.push(chooserHref)}
    />
  );
}
