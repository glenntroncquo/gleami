"use client";

import { format } from "date-fns";
import { useTranslations } from "next-intl";

import { useDateFnsLocale } from "@/lib/date-utils";
import { formatAmount, formatFormula, type FicheDraftLine } from "@/lib/fiche/draft";
import { visitAge, visitDay, type FicheVisit } from "@/lib/fiche/history";

/** Product, what was mixed, and how much. Formulas wrap: a cut-off formula is useless. */
export function FormulaText({
  line,
  showAmount = true,
}: {
  line: FicheDraftLine;
  /** False when the amount is edited next to it. */
  showAmount?: boolean;
}) {
  const t = useTranslations("fiche");
  const formula = formatFormula(line);
  const amount = formatAmount(line);
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <span className="min-w-0 flex-1 break-words">
        <span className="text-sm font-medium text-gray-900">
          {line.productName.trim() || t("product")}
        </span>
        {line.productLine ? (
          <span className="ml-1.5 text-xs text-gray-500">{line.productLine}</span>
        ) : null}
        {formula ? <span className="block text-sm text-gray-700">{formula}</span> : null}
      </span>
      {showAmount && amount ? (
        <span className="shrink-0 text-sm font-semibold tabular-nums text-gray-900">
          {amount}
        </span>
      ) : null}
    </span>
  );
}

export function useVisitDates() {
  const t = useTranslations("fiche");
  const locale = useDateFnsLocale();
  const today = format(new Date(), "yyyy-MM-dd");
  return {
    isToday: (visit: FicheVisit) => visitDay(visit) === today,
    age: (visit: FicheVisit) => {
      const age = visitAge(visitDay(visit), today);
      return age && t(`age.${age.unit}`, { count: age.count });
    },
    // Noon keeps the salon's day the same in every time zone.
    date: (visit: FicheVisit) =>
      format(new Date(`${visitDay(visit)}T12:00:00`), "EEE d MMM yyyy", { locale }),
  };
}
