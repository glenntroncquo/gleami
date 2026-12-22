"use client";

import { useTranslations } from "next-intl";

import { FormulaText } from "@/components/fiche/fiche-text";
import { draftLinesFromFiche, type FicheContent } from "@/lib/fiche/draft";

/** Read-only fiche inside a visit of the client's history. */
export function FicheSummary({ fiche }: { fiche: FicheContent }) {
  const t = useTranslations("fiche");
  return (
    <div className="mt-2 space-y-1 rounded-md bg-muted/40 p-2 text-sm">
      <div className="text-xs font-medium text-muted-foreground">{t("title")}</div>
      {draftLinesFromFiche(fiche).map((line, index) => (
        <FormulaText key={fiche.lines[index].id ?? index} line={line} />
      ))}
      {fiche.notes?.trim() ? (
        <p className="whitespace-pre-wrap text-gray-700">{fiche.notes}</p>
      ) : null}
    </div>
  );
}
