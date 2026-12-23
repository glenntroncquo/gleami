"use client";

import { useId, type KeyboardEvent } from "react";
import { RiArrowDownSLine, RiDeleteBinLine } from "@remixicon/react";
import { useTranslations } from "next-intl";

import { BottleOpened } from "@/components/fiche/bottle-opened";
import { FormulaText, useVisitDates } from "@/components/fiche/fiche-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  cleanQuantityInput,
  formatAmount,
  formatFormula,
  type FicheDraftLine,
} from "@/lib/fiche/draft";
import { lastUseOfLine } from "@/lib/fiche/history";
import type { FicheLine, FicheSession, FicheSnapshot } from "@/lib/fiche/session";
import { cn } from "@/lib/utils";

type FicheLineRowProps = {
  line: FicheLine;
  snapshot: FicheSnapshot;
  session: FicheSession;
  /** Null for a fiche without a visit: opened bottles are booked on a visit. */
  appointmentId: string | null;
  locationId: string | null;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
};

export function FicheLineRow({ line, expanded, onExpandedChange, ...editor }: FicheLineRowProps) {
  const t = useTranslations("fiche");
  const editorId = useId();
  return (
    <div className={cn(expanded && "bg-gray-50")}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={editorId}
        onClick={() => onExpandedChange(!expanded)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left outline-none hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <FormulaText line={line} />
        {!expanded && !line.quantity.trim() ? (
          <span className="shrink-0 text-xs font-medium text-gray-500">
            {t("quantity")}
          </span>
        ) : null}
        <RiArrowDownSLine
          size={16}
          className={cn("shrink-0 text-gray-400 transition-transform", expanded && "rotate-180")}
          aria-hidden="true"
        />
      </button>
      {expanded ? (
        <div id={editorId} className="space-y-3 px-3 pb-3 pt-1">
          <FicheLineEditor line={line} onDone={() => onExpandedChange(false)} {...editor} />
        </div>
      ) : null}
    </div>
  );
}

function FicheLineEditor({
  line,
  snapshot,
  session,
  appointmentId,
  locationId,
  onDone,
}: Omit<FicheLineRowProps, "expanded" | "onExpandedChange"> & { onDone: () => void }) {
  const t = useTranslations("fiche");
  const dates = useVisitDates();
  const id = useId();

  const update = (patch: Partial<FicheDraftLine>) => session.updateLine(line.key, patch);
  const doneOnEnter = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onDone();
  };

  const units = ["ml", "g", t("unitPiece")];
  if (line.unit.trim() && !units.includes(line.unit)) units.push(line.unit);

  const lastUse = lastUseOfLine(snapshot.visits, snapshot.lines, line.key);
  const last = lastUse?.line;
  const lastText = last
    ? [formatFormula(last), formatAmount(last)].filter(Boolean).join(" · ")
    : "";
  const sameAsLast =
    last?.specification === line.specification &&
    last.quantity === line.quantity &&
    last.unit === line.unit &&
    last.note === line.note;

  return (
    <>
      {lastUse && last && lastText && !sameAsLast ? (
        <div className="flex items-center gap-3 rounded-md bg-blue-50 py-2 pl-3 pr-2">
          <div className="min-w-0 flex-1 break-words text-sm text-gray-900">
            <div className="text-xs text-gray-500">
              {[dates.date(lastUse.visit), lastUse.visit.treatments.join(" + ")]
                .filter(Boolean)
                .join(" · ")}
            </div>
            {lastText}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              update({
                specification: last.specification,
                quantity: last.quantity,
                unit: last.unit,
                note: last.note,
              })
            }
          >
            {t("useSame")}
          </Button>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-quantity`}>{t("quantity")}</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={`${id}-quantity`}
            autoFocus
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={line.quantity}
            onChange={(event) => update({ quantity: cleanQuantityInput(event.target.value) })}
            onKeyDown={doneOnEnter}
            className="w-24 bg-white tabular-nums"
          />
          <div role="group" aria-label={t("unit")} className="flex flex-wrap gap-1.5">
            {units.map((unit) => {
              const selected = line.unit === unit;
              return (
                <Button
                  key={unit}
                  type="button"
                  size="sm"
                  variant={selected ? "default" : "outline"}
                  aria-pressed={selected}
                  onClick={() => update({ unit: selected ? "" : unit })}
                >
                  {unit}
                </Button>
              );
            })}
          </div>
        </div>
      </div>

      {line.productId && locationId && appointmentId ? (
        <BottleOpened
          key={line.productId}
          productId={line.productId}
          locationId={locationId}
          appointmentId={appointmentId}
        />
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-specification`}>{t("specification")}</Label>
        <Input
          id={`${id}-specification`}
          autoComplete="off"
          placeholder={t("specificationPlaceholder")}
          value={line.specification}
          onChange={(event) => update({ specification: event.target.value })}
          onKeyDown={doneOnEnter}
          className="bg-white"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-note`}>{t("lineNote")}</Label>
        <Input
          id={`${id}-note`}
          autoComplete="off"
          placeholder={t("lineNotePlaceholder")}
          value={line.note}
          onChange={(event) => update({ note: event.target.value })}
          onKeyDown={doneOnEnter}
          className="bg-white"
        />
      </div>

      <div className="flex items-center justify-between">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-gray-500 hover:text-red-600"
          onClick={() => session.removeLine(line.key)}
        >
          <RiDeleteBinLine aria-hidden="true" />
          {t("removeLine")}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          {t("done")}
        </Button>
      </div>
    </>
  );
}
