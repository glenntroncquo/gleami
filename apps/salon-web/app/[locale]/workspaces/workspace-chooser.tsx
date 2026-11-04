"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, useTransition } from "react";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { LoadingDots } from "@/components/ui/loading-dots";
import { selectEstablishedCompany } from "@/lib/auth/select-company";
import type { AccountCompany, AccountDraft } from "@/lib/auth/account-access";

export function WorkspaceChooser({
  locale,
  companies,
  drafts,
}: {
  locale: string;
  companies: AccountCompany[];
  drafts: AccountDraft[];
}) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const openSalon = (companyId: string) => {
    if (pending) return;
    setPendingId(companyId);
    startTransition(async () => {
      try {
        await selectEstablishedCompany(companyId, locale);
      } catch (error) {
        const digest = typeof error === "object" && error !== null && "digest" in error
          ? String((error as { digest?: unknown }).digest)
          : "";
        if (digest.startsWith("NEXT_REDIRECT")) throw error;
        setPendingId(null);
        toast.error(error instanceof Error ? error.message : "Could not open this salon");
      }
    });
  };

  return (
    <main className="min-h-screen bg-white text-[#101114]">
      <header className="sticky top-0 z-10 border-b border-[#ECEDEF] bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-[76px] w-full max-w-6xl items-center px-5 sm:px-8">
          <Image src="/gleami-wordmark.svg" alt="Gleami" width={112} height={38} priority className="h-8 w-auto" />
        </div>
      </header>

      <section className="mx-auto w-full max-w-[720px] px-5 pb-24 pt-8 sm:px-8 sm:pt-12">
        <p className="text-sm font-semibold text-[#737989]">Your salons</p>
        <h1 className="mt-3 max-w-[620px] text-[34px] font-semibold leading-[1.12] tracking-[-0.04em] sm:text-[42px]">
          Choose where to continue
        </h1>
        <p className="mt-4 max-w-[610px] text-base leading-7 text-[#737989] sm:text-[17px]">
          An unfinished company stays in setup. It does not replace a salon you already use.
        </p>

        {companies.length > 0 && (
          <div className="mt-10">
            <h2 className="mb-3 text-sm font-semibold">Open a salon</h2>
            <div className="space-y-2.5">
              {companies.map((company) => {
                const opening = pending && pendingId === company.id;
                return (
                  <button
                    key={company.id}
                    type="button"
                    disabled={pending}
                    onClick={() => openSalon(company.id)}
                    className="flex min-h-[68px] w-full items-center justify-between gap-4 rounded-[14px] border border-[#E5E9F2] bg-white px-5 text-left transition hover:border-[#6488E8] disabled:cursor-default disabled:hover:border-[#E5E9F2]"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-medium">{company.name}</span>
                      {company.via === "location" && (
                        <span className="mt-0.5 block text-sm font-normal text-[#737989]">Location access</span>
                      )}
                    </span>
                    <span className="shrink-0 text-sm font-semibold text-[#4361DB]">
                      {opening ? <LoadingDots label="Opening" /> : "Open"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {drafts.length > 0 && (
          <div className="mt-10">
            <h2 className="mb-3 text-sm font-semibold">Continue setup</h2>
            <div className="space-y-2.5">
              {drafts.map((draft) => (
                <Link
                  key={draft.id}
                  href={`/${locale}/setup?draft=${draft.id}`}
                  aria-disabled={pending}
                  className={`flex min-h-[68px] items-center justify-between gap-4 rounded-[14px] border border-[#E5E9F2] bg-white px-5 transition hover:border-[#6488E8] ${pending ? "pointer-events-none opacity-60" : ""}`}
                >
                  <span className="truncate text-[15px] font-medium">{draft.name}</span>
                  <span className="shrink-0 text-sm font-medium text-[#737989]">Step {draft.currentStep} of 6</span>
                </Link>
              ))}
            </div>
          </div>
        )}

        <Link
          href={`/${locale}/setup?new=1&fresh=1`}
          aria-disabled={pending}
          className={`mt-10 flex min-h-[68px] items-center justify-between gap-4 rounded-[14px] border border-dashed border-[#D7D7D9] px-5 text-[15px] font-medium text-[#4361DB] transition hover:border-[#6488E8] hover:bg-[#F7F8FC] ${pending ? "pointer-events-none opacity-60" : ""}`}
        >
          Start a new salon
          <ArrowRight className="h-4 w-4" />
        </Link>
      </section>
    </main>
  );
}
