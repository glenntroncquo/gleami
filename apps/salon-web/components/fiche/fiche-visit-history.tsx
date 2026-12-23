"use client";

import { useEffect } from "react";
import { RiAddLine, RiCheckLine, RiFileCopyLine } from "@remixicon/react";
import { useTranslations } from "next-intl";

import { FormulaText, useVisitDates } from "@/components/fiche/fiche-text";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { draftLinesFromFiche, hasSameFormula } from "@/lib/fiche/draft";
import type { FicheVisit } from "@/lib/fiche/history";
import type { FicheLine, FicheSession, FicheSnapshot } from "@/lib/fiche/session";

export function FicheVisitHistory({
  snapshot,
  session,
}: {
  snapshot: FicheSnapshot;
  session: FicheSession;
}) {
  const t = useTranslations("fiche");
  const { visits, history, hasMoreVisits } = snapshot;
  const clientId = snapshot.visit?.clientId;
  const start = snapshot.visit?.start;

  useEffect(() => {
    void session.reloadVisits();
  }, [session, clientId, start]);

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-gray-900">{t("earlierVisits")}</h3>
      {visits.map((visit) => (
        <VisitCard
          key={visit.id}
          visit={visit}
          currentLines={snapshot.lines}
          session={session}
        />
      ))}
      {history === "loading" && visits.length === 0 ? (
        <div className="space-y-3" role="status" aria-busy="true" aria-label={t("loading")}>
          <Skeleton className="h-20 w-full rounded-lg" />
          <Skeleton className="h-20 w-full rounded-lg" />
        </div>
      ) : history === "failed" ? (
        <div className="flex items-center justify-between gap-3 text-sm text-gray-500">
          {t("historyFailed")}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void session.loadMoreVisits()}
          >
            {t("retry")}
          </Button>
        </div>
      ) : hasMoreVisits ? (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={history === "loading"}
          onClick={() => void session.loadMoreVisits()}
        >
          {t("showEarlier")}
        </Button>
      ) : visits.length === 0 ? (
        <p className="text-sm text-gray-500">
          {t("noEarlierVisits")}. {t("noEarlierVisitsHint")}
        </p>
      ) : null}
    </section>
  );
}

/** One earlier visit: what was done, when, by whom, and with which formula. */
function VisitCard({
  visit,
  currentLines,
  session,
}: {
  visit: FicheVisit;
  currentLines: FicheLine[];
  session: FicheSession;
}) {
  const t = useTranslations("fiche");
  const dates = useVisitDates();
  const { fiche } = visit;
  const lines = draftLinesFromFiche(fiche);
  const allCopied = lines.every((line) => hasSameFormula(currentLines, line));

  return (
    <article className="divide-y divide-gray-100 rounded-lg border border-gray-200">
      <div className="flex items-stretch gap-3 px-3 py-2.5">
        <span
          className="w-1 shrink-0 rounded-full"
          style={{ backgroundColor: visit.color }}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h4 className="break-words text-sm font-semibold text-gray-900">
            {visit.treatments.join(" + ") ||
              t(visit.appointmentId ? "unknownTreatment" : "title")}
          </h4>
          <p className="text-xs text-gray-500">
            {[dates.age(visit), dates.date(visit), visit.staff.join(", ")]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {fiche ? null : <p className="text-xs text-gray-500">{t("nothingNoted")}</p>}
        </div>
        {fiche && lines.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-mr-1.5 self-start"
            disabled={allCopied}
            onClick={() => session.copyFiche(fiche)}
          >
            {allCopied ? (
              <RiCheckLine aria-hidden="true" />
            ) : (
              <RiFileCopyLine aria-hidden="true" />
            )}
            {allCopied ? t("copied") : t("copyAll")}
          </Button>
        ) : null}
      </div>
      {lines.map((line, index) => {
        const added = hasSameFormula(currentLines, line);
        const label = t(added ? "alreadyAdded" : "useAgain", { product: line.productName });
        return (
          <div
            key={fiche?.lines[index]?.id ?? index}
            className="flex items-center gap-2 py-1.5 pl-3 pr-1.5"
          >
            <FormulaText line={line} />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={added}
              aria-label={label}
              title={label}
              onClick={() => session.addLine(line)}
            >
              {added ? (
                <RiCheckLine className="text-emerald-600" aria-hidden="true" />
              ) : (
                <RiAddLine aria-hidden="true" />
              )}
            </Button>
          </div>
        );
      })}
      {fiche?.notes?.trim() ? (
        <p className="whitespace-pre-wrap break-words px-3 py-2.5 text-sm text-gray-700">
          {fiche.notes}
        </p>
      ) : null}
    </article>
  );
}
