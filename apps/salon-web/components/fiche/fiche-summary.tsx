"use client";

import { RiPencilLine } from "@remixicon/react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  draftLinesFromFiche,
  formatAmount,
  formatFormula,
  type FicheContent,
} from "@/lib/fiche/draft";

/** Read-only fiche inside a visit of the client's history. */
export function FicheSummary({ fiche, onEdit }: { fiche: FicheContent; onEdit: () => void }) {
  const t = useTranslations("fiche");
  const tCommon = useTranslations("common");
  const lines = draftLinesFromFiche(fiche);
  return (
    <section aria-label={t("title")} className="bg-muted mt-3 flex items-start gap-1 rounded-lg py-1 pr-1 pl-3">
      <div className="min-w-0 flex-1 space-y-2 py-1.5">
      {lines.map((line, index) => {
        const formula = formatFormula(line);
        return (
          <div
            key={fiche.lines[index].id ?? index}
            className="flex items-baseline justify-between gap-3 text-sm leading-5"
          >
            <p className="min-w-0 break-words">
              <span className="font-medium">{line.productName.trim() || t("product")}</span>
              {line.productLine ? (
                <span className="text-muted-foreground ml-1.5 text-xs">{line.productLine}</span>
              ) : null}
              {formula ? <span className="block">{formula}</span> : null}
            </p>
            <span className="shrink-0 font-medium tabular-nums">{formatAmount(line)}</span>
          </div>
        );
      })}
      {fiche.notes?.trim() ? (
        <p className="text-muted-foreground text-sm leading-relaxed break-words whitespace-pre-wrap">
          {fiche.notes}
        </p>
      ) : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="text-muted-foreground size-8"
        aria-label={`${t("title")}: ${tCommon("edit")}`}
        title={tCommon("edit")}
        onClick={onEdit}
      >
        <RiPencilLine />
      </Button>
    </section>
  );
}
