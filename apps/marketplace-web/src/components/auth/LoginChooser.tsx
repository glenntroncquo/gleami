import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";
import { LanguagePicker } from "@/components/LanguagePicker";
import { Logo } from "@/components/ui/Logo";
import { loginCopy } from "@/components/auth/login-copy";
import { routeFor, type Locale } from "@/lib/i18n";
import { salonLoginUrl } from "@/lib/salon-app";

type LoginChooserProps = {
  locale: Locale;
};

export function LoginChooser({ locale }: LoginChooserProps) {
  const copy = loginCopy(locale);
  const route = { kind: "login" as const };
  const customersHref = routeFor(locale, { kind: "login-clients" });
  const professionalsHref = salonLoginUrl(locale);
  const backHref = routeFor(locale, { kind: "home" });

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-10 pt-4">
        <div className="flex items-center justify-between">
          <Link
            href={backHref}
            aria-label={copy.back}
            className="flex h-11 w-11 items-center justify-center rounded-full text-ink hover:bg-ink/[0.04]"
          >
            <ArrowLeftIcon aria-hidden="true" className="h-5 w-5" />
          </Link>
          <Logo className="h-7 w-auto" />
          <span className="w-11" aria-hidden="true" />
        </div>

        <h1 className="mt-10 text-center text-[28px] font-semibold tracking-tight text-ink">
          {copy.chooserTitle}
        </h1>

        <div className="mt-8 flex flex-col gap-3">
          <Link
            href={customersHref}
            className="rounded-[18px] bg-white px-5 py-5 ring-1 ring-line transition hover:bg-white hover:ring-ink/15"
          >
            <p className="text-[17px] font-semibold tracking-tight text-ink">
              {copy.customersTitle}
            </p>
            <p className="mt-1 text-[14px] leading-5 text-muted">
              {copy.customersSubtitle}
            </p>
          </Link>
          <a
            href={professionalsHref}
            className="rounded-[18px] bg-white px-5 py-5 ring-1 ring-line transition hover:bg-white hover:ring-ink/15"
          >
            <p className="text-[17px] font-semibold tracking-tight text-ink">
              {copy.professionalsTitle}
            </p>
            <p className="mt-1 text-[14px] leading-5 text-muted">
              {copy.professionalsSubtitle}
            </p>
          </a>
        </div>

        <div className="mt-auto flex justify-center pt-12">
          <LanguagePicker locale={locale} route={route} />
        </div>
      </div>
    </div>
  );
}
