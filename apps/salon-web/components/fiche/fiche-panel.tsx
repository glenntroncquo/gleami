"use client";

import { useId, useState } from "react";
import { RiAddLine, RiCheckLine } from "@remixicon/react";
import { useTranslations } from "next-intl";

import { FicheLineRow } from "@/components/fiche/fiche-line-row";
import { FicheProductPicker } from "@/components/fiche/fiche-product-picker";
import { useVisitDates } from "@/components/fiche/fiche-text";
import { FicheVisitHistory } from "@/components/fiche/fiche-visit-history";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useFicheSnapshot } from "@/hooks/use-fiche-session";
import {
  ficheCount,
  type FicheSession,
  type FicheSnapshot,
  type OpenVisit,
} from "@/lib/fiche/session";

/** Subscribes on its own, so typing in the fiche does not re-render the whole appointment sheet. */
export function FicheCountBadge({ session }: { session: FicheSession | null }) {
  const count = ficheCount(useFicheSnapshot(session));
  if (!count) return null;
  return (
    <Badge variant="secondary" className="ml-1.5 tabular-nums">
      {count}
    </Badge>
  );
}

function SaveStatus({ save }: { save: FicheSnapshot["save"] }) {
  const t = useTranslations("fiche");
  return (
    <span
      role="status"
      className="flex shrink-0 items-center gap-1 pt-0.5 text-xs text-gray-500"
    >
      {save === "saving" ? t("saving") : null}
      {save === "saved" ? (
        <>
          <RiCheckLine size={14} className="text-emerald-600" aria-hidden="true" />
          {t("saved")}
        </>
      ) : null}
    </span>
  );
}

export function FichePanel({ session }: { session: FicheSession | null }) {
  const t = useTranslations("fiche");
  const snapshot = useFicheSnapshot(session);

  if (!session) return null;
  if (snapshot.status === "failed") {
    return (
      <div className="flex items-center justify-between gap-3 text-sm text-gray-500">
        {t("loadFailed")}
        <Button type="button" variant="outline" size="sm" onClick={() => void session.reload()}>
          {t("retry")}
        </Button>
      </div>
    );
  }
  if (!snapshot.visit) {
    return (
      <div className="space-y-4" role="status" aria-busy="true" aria-label={t("loading")}>
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-24 w-full rounded-lg" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  if (!snapshot.visit.clientId) {
    return <p className="text-sm text-muted-foreground">{t("needsClient")}</p>;
  }
  return <FicheEditor visit={snapshot.visit} snapshot={snapshot} session={session} />;
}

function FicheEditor({
  visit,
  snapshot,
  session,
}: {
  visit: OpenVisit;
  snapshot: FicheSnapshot;
  session: FicheSession;
}) {
  const t = useTranslations("fiche");
  const dates = useVisitDates();
  const notesId = useId();
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const { lines, notes, save } = snapshot;

  return (
    <div className="space-y-6">
      {save === "failed" ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg bg-red-50 py-1.5 pl-3 pr-1.5 text-sm font-medium text-red-700"
        >
          {t("saveFailed")}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="hover:bg-red-100 hover:text-red-700"
            onClick={() => void session.flush()}
          >
            {t("retry")}
          </Button>
        </div>
      ) : null}

      <section className="space-y-3">
        <div className="flex items-stretch gap-3">
          <span
            className="w-1 shrink-0 rounded-full"
            style={{ backgroundColor: visit.color }}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-base font-semibold text-gray-900">
              {visit.treatments.join(" + ") ||
                t(visit.appointmentId ? "unknownTreatment" : "title")}
            </h3>
            <p className="text-sm text-gray-500">
              {[
                dates.isToday(visit) ? t("age.today") : dates.date(visit),
                visit.start.slice(11, 16),
                visit.staff.join(", "),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <SaveStatus save={save} />
        </div>

        {lines.length > 0 ? (
          <div className="divide-y divide-gray-200 overflow-hidden rounded-lg border border-gray-200">
            {lines.map((line) => (
              <FicheLineRow
                key={line.key}
                line={line}
                snapshot={snapshot}
                session={session}
                appointmentId={visit.appointmentId}
                locationId={visit.locationId}
                expanded={openLine === line.key}
                onExpandedChange={(expanded) => setOpenLine(expanded ? line.key : null)}
              />
            ))}
          </div>
        ) : null}

        {picking ? (
          <FicheProductPicker
            snapshot={snapshot}
            session={session}
            onClose={() => setPicking(false)}
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setOpenLine(null);
              setPicking(true);
            }}
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-gray-300 py-2.5 text-sm text-gray-600 outline-none transition-colors hover:border-gray-400 hover:bg-gray-50 hover:text-gray-900 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RiAddLine size={16} aria-hidden="true" />
            {t("addProducts")}
          </button>
        )}
      </section>

      <div className="space-y-1.5">
        <Label htmlFor={notesId}>{t("technique")}</Label>
        <Textarea
          id={notesId}
          value={notes}
          onChange={(event) => session.setNotes(event.target.value)}
          onBlur={() => void session.flush()}
          placeholder={t("notesPlaceholder")}
        />
      </div>

      <FicheVisitHistory snapshot={snapshot} session={session} />
    </div>
  );
}
