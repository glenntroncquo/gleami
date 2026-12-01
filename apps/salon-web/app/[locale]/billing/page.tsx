"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";

export default function BillingPage() {
  return (
    <Suspense fallback={null}>
      <BillingRedirect />
    </Suspense>
  );
}

function BillingRedirect() {
  const router = useRouter();
  const locale = useLocale();
  const searchParams = useSearchParams();

  useEffect(() => {
    const params = new URLSearchParams();
    params.set("section", "billing");
    const connect = searchParams.get("connect");
    if (connect) params.set("connect", connect);
    router.replace(`/${locale}/settings?${params.toString()}`);
  }, [locale, router, searchParams]);

  return null;
}
