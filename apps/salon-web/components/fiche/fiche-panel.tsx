"use client";

import { useEffect, useId, useState } from "react";
import { RiCheckLine } from "@remixicon/react";
import { useTranslations } from "next-intl";

import { FicheLineRow } from "@/components/fiche/fiche-line-row";
import { FicheProductPicker } from "@/components/fiche/fiche-product-picker";
import { useVisitDates } from "@/components/fiche/fiche-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useFicheSnapshot } from "@/hooks/use-fiche-session";
import type { FicheDraftLine } from "@/lib/fiche/draft";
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

/** With `isColumn` it fills a panel of its own, laid out as the checkout panel. */
export function FichePanel({
  session,
  isColumn = false,
}: {
  session: FicheSession | null;
  isColumn?: boolean;
}) {
  const snapshot = useFicheSnapshot(session);
  if (!session) return null;
  if (snapshot.status !== "failed" && snapshot.visit?.clientId) {
    return (
      <FicheEditor
        visit={snapshot.visit}
        snapshot={snapshot}
        session={session}
        isColumn={isColumn}
      />
    );
  }
  const status = <FicheStatus snapshot={snapshot} session={session} />;
  return isColumn ? <div className="p-6">{status}</div> : status;
}

function FicheStatus({ snapshot, session }: { snapshot: FicheSnapshot; session: FicheSession }) {
  const t = useTranslations("fiche");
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
  return <p className="text-sm text-muted-foreground">{t("needsClient")}</p>;
}

function FicheEditor({
  visit,
  snapshot,
  session,
  isColumn,
}: {
  visit: OpenVisit;
  snapshot: FicheSnapshot;
  session: FicheSession;
  isColumn: boolean;
}) {
  const t = useTranslations("fiche");
  const dates = useVisitDates();
  const notesId = useId();
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [addedKey, setAddedKey] = useState<string | null>(null);
  const { lines, notes, save } = snapshot;
  const date = dates.isToday(visit) ? t("age.today") : dates.date(visit);

  // Earlier visits feed "same as last time", the search order and the last-use hints.
  const clientId = visit.clientId;
  const start = visit.start;
  useEffect(() => {
    void session.reloadVisits();
  }, [session, clientId, start]);

  const isEmpty = lines.length === 0 && !notes.trim();
  const previous = snapshot.visits.find((earlier) => earlier.fiche)?.fiche ?? null;

  /** Adds a line and puts the cursor in its amount. */
  const add = (line: FicheDraftLine) => {
    const before = new Set(session.getSnapshot().lines.map((item) => item.key));
    session.addLine(line);
    const first = session.getSnapshot().lines.find((item) => !before.has(item.key));
    setAddedKey(first?.key ?? null);
    setOpenLine(null);
  };

  const picker = (
    <FicheProductPicker
      snapshot={snapshot}
      session={session}
      onAdd={add}
      className={isColumn ? "h-20 border-b border-gray-200 bg-white px-6" : undefined}
      dropdownClassName={isColumn ? undefined : "mt-2 rounded-lg border"}
    />
  );
  const editor = (
    <div className="space-y-5">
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

      <section className="flex items-stretch gap-3">
        <span
          className="w-1 shrink-0 rounded-full"
          style={{ backgroundColor: visit.color }}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-base font-semibold text-gray-900">
            {visit.treatments.join(" + ") ||
              (visit.appointmentId ? t("unknownTreatment") : date)}
          </h3>
          <p className="text-sm text-gray-500">
            {[
              visit.appointmentId ? date : null,
              visit.start.slice(11, 16),
              visit.staff.join(", "),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <SaveStatus save={save} />
      </section>

      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white transition-colors focus-within:border-gray-400">
        <textarea
          id={notesId}
          rows={3}
          aria-label={t("whatDidYouDo")}
          placeholder={t("whatDidYouDo")}
          value={notes}
          onChange={(event) => session.setNotes(event.target.value)}
          onBlur={() => void session.flush()}
          className="block max-h-72 min-h-20 w-full resize-none bg-transparent px-3 py-2.5 text-[15px] leading-relaxed outline-none [field-sizing:content] placeholder:text-gray-400"
        />
        {lines.length > 0 ? (
          <ul className="divide-y divide-gray-100 border-t border-gray-100">
            {lines.map((line) => (
              <FicheLineRow
                key={line.key}
                line={line}
                isAdded={line.key === addedKey}
                snapshot={snapshot}
                session={session}
                appointmentId={visit.appointmentId}
                locationId={visit.locationId}
                expanded={openLine === line.key}
                onExpandedChange={(expanded) => setOpenLine(expanded ? line.key : null)}
              />
            ))}
          </ul>
        ) : null}
        {isEmpty && previous ? (
          <div className="border-t border-gray-100 px-3 py-1">
            <button
              type="button"
              onClick={() => session.copyFiche(previous)}
              className="h-8 cursor-pointer rounded-sm text-sm text-gray-500 outline-none transition-colors hover:text-gray-900 focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("sameAsLastTime")}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );

  if (!isColumn) {
    return (
      <div className="space-y-5">
        {picker}
        {editor}
      </div>
    );
  }
  return (
    <>
      {picker}
      <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain p-6">{editor}</div>
    </>
  );
}
