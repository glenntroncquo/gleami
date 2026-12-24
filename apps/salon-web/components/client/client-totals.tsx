"use client";

import { format } from "date-fns";
import { useFormatter, useTranslations } from "next-intl";

import type { ClientTotals as Totals } from "@/lib/api/client/queries/fetch-client-totals";
import { visitAge } from "@/lib/fiche/history";

export function ClientTotals({
  totals,
  lastVisit,
}: {
  totals: Totals | null;
  lastVisit: string | null;
}) {
  const t = useTranslations();
  const formatter = useFormatter();
  const age =
    lastVisit && visitAge(lastVisit.slice(0, 10), format(new Date(), "yyyy-MM-dd"));

  const figures = [
    { label: t("clients.visits"), value: totals ? formatter.number(totals.visits) : "–" },
    {
      label: t("appointments.sheet.lastVisit"),
      value: age ? t(`fiche.age.${age.unit}`, { count: age.count }) : "–",
    },
    {
      label: t("clients.spent"),
      value: totals
        ? formatter.number(totals.spent, { style: "currency", currency: "EUR" })
        : "–",
    },
  ];

  return (
    <dl className="bg-muted grid grid-cols-[auto_1fr_auto] divide-x rounded-xl py-3">
      {figures.map((figure) => (
        <div key={figure.label} className="flex min-w-0 flex-col-reverse px-4">
          <dd className="text-[15px] leading-6 font-semibold tabular-nums">{figure.value}</dd>
          <dt className="text-muted-foreground text-xs">{figure.label}</dt>
        </div>
      ))}
    </dl>
  );
}
