"use client";

import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { RiArrowDownSLine, RiCloseLine } from "@remixicon/react";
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
  /** Just put on the fiche. */
  isAdded: boolean;
  snapshot: FicheSnapshot;
  session: FicheSession;
  /** Null for a fiche without a visit: opened bottles are booked on a visit. */
  appointmentId: string | null;
  locationId: string | null;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
};

export function FicheLineRow({
  line,
  isAdded,
  expanded,
  onExpandedChange,
  ...editor
}: FicheLineRowProps) {
  const t = useTranslations("fiche");
  const editorId = useId();
  const amountRef = useRef<HTMLInputElement>(null);
  const product = line.productName.trim() || t("product");
  const hasAmount = Boolean(line.unit.trim() || line.quantity.trim());
  const units = ["ml", "g", t("unitPiece")];
  if (line.unit.trim() && !units.includes(line.unit)) units.push(line.unit);

  useEffect(() => {
    if (isAdded && hasAmount) amountRef.current?.focus();
  }, [isAdded, hasAmount]);

  return (
    <li className={cn(expanded && "bg-gray-50")}>
      <div className="flex items-center">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={editorId}
          onClick={() => onExpandedChange(!expanded)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-2.5 pl-3 text-left outline-none hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <FormulaText line={line} showAmount={!hasAmount} />
          <RiArrowDownSLine
            size={16}
            className={cn(
              "shrink-0 text-gray-400 transition-transform",
              expanded && "rotate-180",
            )}
            aria-hidden="true"
          />
        </button>
        {hasAmount ? (
          <div className="flex shrink-0 items-center">
            <input
              ref={amountRef}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="done"
              aria-label={`${product}: ${t("quantity")}`}
              placeholder="0"
              value={line.quantity}
              onFocus={(event) => event.target.select()}
              onChange={(event) =>
                editor.session.updateLine(line.key, {
                  quantity: cleanQuantityInput(event.target.value),
                })
              }
              onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
              className="h-8 w-14 rounded-md bg-gray-100 px-2 text-right text-sm tabular-nums outline-none placeholder:text-gray-400 focus:ring-2 focus:ring-ring"
            />
            <button
              type="button"
              aria-label={`${product}: ${t("unit")} ${line.unit}`}
              title={t("unit")}
              onClick={() =>
                editor.session.updateLine(line.key, {
                  unit: units[(units.indexOf(line.unit) + 1) % units.length],
                })
              }
              className="h-8 min-w-9 cursor-pointer rounded-md px-1.5 text-left text-sm text-gray-500 outline-none hover:text-gray-900 focus-visible:ring-2 focus-visible:ring-ring"
            >
              {line.unit || "–"}
            </button>
          </div>
        ) : null}
        <button
          type="button"
          aria-label={`${product}: ${t("removeLine")}`}
          title={t("removeLine")}
          onClick={() => editor.session.removeLine(line.key)}
          className="mr-1 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-gray-400 outline-none hover:text-red-600 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RiCloseLine size={16} aria-hidden="true" />
        </button>
      </div>
      {expanded ? (
        <div id={editorId} className="space-y-3 px-3 pb-3 pt-1">
          <FicheLineEditor
            line={line}
            hideQuantity={hasAmount}
            onDone={() => onExpandedChange(false)}
            {...editor}
          />
        </div>
      ) : null}
    </li>
  );
}

function FicheLineEditor({
  line,
  snapshot,
  session,
  appointmentId,
  locationId,
  hideQuantity,
  onDone,
}: Omit<FicheLineRowProps, "isAdded" | "expanded" | "onExpandedChange"> & {
  /** The amount is edited in the row itself. */
  hideQuantity: boolean;
  onDone: () => void;
}) {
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

      {!hideQuantity ? (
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
      ) : null}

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

      <div className="flex justify-end">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          {t("done")}
        </Button>
      </div>
    </>
  );
}
