"use client";

import { useEffect, useState } from "react";
import { RiAddLine, RiCheckLine, RiCloseLargeLine } from "@remixicon/react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  draftLinesFromFiche,
  emptyFicheLine,
  fetchAppointmentFiche,
  fetchFicheCatalogProducts,
  fetchPreviousClientFiche,
  saveTreatmentFiche,
  type CatalogProductOption,
  type TreatmentFiche,
  type TreatmentFicheDraftLine,
} from "@/lib/api/client/treatment-fiche";

type TreatmentFichePanelProps = {
  appointmentId: string;
  clientId: string | null;
  companyId: string | null;
};

function formatLine(line: TreatmentFiche["lines"][number]) {
  return [line.product_name, line.specification, line.quantity != null ? `${line.quantity}${line.unit ? ` ${line.unit}` : ""}` : null, line.note]
    .filter(Boolean)
    .join(" · ");
}

function lineTitle(line: TreatmentFicheDraftLine, unnamed: string) {
  return line.productName.trim() || unnamed;
}

function lineIsComplete(line: TreatmentFicheDraftLine) {
  return Boolean(line.productId);
}

function lineSummary(line: TreatmentFicheDraftLine) {
  return [
    line.specification.trim() || null,
    line.quantity.trim()
      ? `${line.quantity.trim()}${line.unit.trim() ? ` ${line.unit.trim()}` : ""}`
      : null,
    line.note.trim() || null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function TreatmentFichePanel({
  appointmentId,
  clientId,
  companyId,
}: TreatmentFichePanelProps) {
  const t = useTranslations("fiche");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<TreatmentFicheDraftLine[]>([emptyFicheLine()]);
  const [products, setProducts] = useState<CatalogProductOption[]>([]);
  const [previous, setPrevious] = useState<TreatmentFiche | null>(null);
  const [loading, setLoading] = useState(
    Boolean(appointmentId && clientId && companyId),
  );
  const [saving, setSaving] = useState(false);
  const [editingIndex, setEditingIndex] = useState(0);

  useEffect(() => {
    if (!appointmentId || !clientId || !companyId) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([
      fetchAppointmentFiche(appointmentId),
      fetchPreviousClientFiche(clientId, appointmentId),
      fetchFicheCatalogProducts(companyId),
    ])
      .then(([fiche, previousFiche, catalog]) => {
        if (cancelled) return;
        setNotes(fiche?.notes ?? "");
        const nextLines = draftLinesFromFiche(fiche);
        setLines(nextLines);
        setEditingIndex(nextLines.every(lineIsComplete) ? -1 : 0);
        setPrevious(previousFiche);
        setProducts(catalog);
      })
      .catch((error) => {
        console.error(error);
        toast.error(t("loadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [appointmentId, clientId, companyId, t]);

  const updateLine = (index: number, patch: Partial<TreatmentFicheDraftLine>) => {
    setLines((current) =>
      current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line)),
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveTreatmentFiche({ appointmentId, notes, lines });
      toast.success(t("saved"));
    } catch (error) {
      console.error(error);
      toast.error(t("saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  if (!appointmentId) return null;

  if (!clientId) {
    return (
      <p className="text-sm text-muted-foreground">{t("needsClient")}</p>
    );
  }

  return (
    <div className="space-y-4">
      {previous ? (
        <div className="rounded-md bg-muted/50 p-3 text-sm">
          <div className="mb-1 font-medium">{t("previous")}</div>
          {previous.notes ? <p className="mb-1">{previous.notes}</p> : null}
          <ul className="space-y-1">
            {previous.lines.map((line, index) => (
              <li key={line.id ?? index}>{formatLine(line)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {loading ? (
        <div
          className="space-y-4"
          role="status"
          aria-busy="true"
          aria-label={t("loading")}
        >
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-20 w-full rounded-md" />
          </div>
          <div className="space-y-2">
            <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="mt-2 h-3 w-44" />
            </div>
            <Skeleton className="h-9 w-full rounded-lg" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-9 w-28 rounded-md" />
            <Skeleton className="h-9 w-28 rounded-md" />
          </div>
        </div>
      ) : (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="fiche-notes">{t("notes")}</Label>
            <Textarea
              id="fiche-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder={t("notesPlaceholder")}
            />
          </div>

          <div className="space-y-2">
            {lines.map((line, index) => {
              const complete = lineIsComplete(line);
              const editing = editingIndex === index;
              if (!editing) {
                const summary = lineSummary(line);
                return (
                  <div
                    key={index}
                    className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 py-1.5 pl-3 pr-1"
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 text-left"
                      onClick={() => setEditingIndex(index)}
                      aria-label={t("editLine")}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-gray-900">
                          {lineTitle(line, t("productPlaceholder"))}
                        </div>
                        {summary ? (
                          <div className="truncate text-xs text-gray-500">{summary}</div>
                        ) : null}
                      </div>
                    </button>
                    {lines.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 shrink-0 p-0 text-gray-400 hover:text-red-600"
                        aria-label={t("removeLine")}
                        onClick={() => {
                          setLines((current) => current.filter((_, lineIndex) => lineIndex !== index));
                          setEditingIndex((current) =>
                            current === index ? -1 : current > index ? current - 1 : current,
                          );
                        }}
                      >
                        <RiCloseLargeLine size={14} aria-hidden="true" />
                      </Button>
                    ) : null}
                  </div>
                );
              }

              return (
                <div
                  key={index}
                  className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3"
                >
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <Label>{t("product")}</Label>
                      <Select
                        value={line.productId ?? undefined}
                        onValueChange={(value) => {
                          const product = products.find((item) => item.id === value);
                          updateLine(index, {
                            productId: value,
                            productName: product?.name || line.productName,
                          });
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder={t("productPlaceholder")} />
                        </SelectTrigger>
                        <SelectContent>
                          {products.length === 0 ? (
                            <div className="px-2 py-1.5 text-sm text-muted-foreground">
                              {t("noProfessionalProducts")}
                            </div>
                          ) : (
                            products.map((product) => (
                              <SelectItem key={product.id} value={product.id}>
                                {product.name || t("unnamedProduct")}
                              </SelectItem>
                            ))
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                    {complete ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="mt-6 h-9 w-9 shrink-0 p-0 text-gray-400 hover:text-gray-900"
                        aria-label={t("doneEditing")}
                        onClick={() => setEditingIndex(-1)}
                      >
                        <RiCheckLine size={16} aria-hidden="true" />
                      </Button>
                    ) : null}
                    {lines.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="mt-6 h-9 w-9 shrink-0 p-0 text-gray-400 hover:text-red-600"
                        aria-label={t("removeLine")}
                        onClick={() => {
                          setLines((current) => current.filter((_, lineIndex) => lineIndex !== index));
                          setEditingIndex((current) =>
                            current === index ? -1 : current > index ? current - 1 : current,
                          );
                        }}
                      >
                        <RiCloseLargeLine size={14} aria-hidden="true" />
                      </Button>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`fiche-spec-${index}`}>{t("specification")}</Label>
                    <Input
                      id={`fiche-spec-${index}`}
                      value={line.specification}
                      onChange={(event) => updateLine(index, { specification: event.target.value })}
                      placeholder={t("specificationPlaceholder")}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={`fiche-qty-${index}`}>{t("quantity")}</Label>
                      <Input
                        id={`fiche-qty-${index}`}
                        inputMode="decimal"
                        value={line.quantity}
                        onChange={(event) => updateLine(index, { quantity: event.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`fiche-unit-${index}`}>{t("unit")}</Label>
                      <Input
                        id={`fiche-unit-${index}`}
                        value={line.unit}
                        onChange={(event) => updateLine(index, { unit: event.target.value })}
                        placeholder={t("unitPlaceholder")}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`fiche-line-note-${index}`}>{t("lineNote")}</Label>
                    <Input
                      id={`fiche-line-note-${index}`}
                      value={line.note}
                      onChange={(event) => updateLine(index, { note: event.target.value })}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              setLines((current) => [...current, emptyFicheLine()]);
              setEditingIndex(lines.length);
            }}
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-gray-300 py-2 text-sm text-gray-600 transition-colors hover:border-gray-400 hover:bg-gray-50 hover:text-gray-900"
          >
            <RiAddLine size={16} aria-hidden="true" />
            {t("addLine")}
          </button>

          <div className="flex flex-wrap gap-2">
            {previous ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setNotes(previous.notes ?? "");
                  const nextLines = draftLinesFromFiche(previous);
                  setLines(nextLines);
                  setEditingIndex(nextLines.every(lineIsComplete) ? -1 : 0);
                }}
              >
                {t("copyPrevious")}
              </Button>
            ) : null}
            <Button type="button" onClick={() => void handleSave()} disabled={saving}>
              {saving ? t("saving") : t("save")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

export function TreatmentFicheSummary({ fiche }: { fiche: TreatmentFiche }) {
  const t = useTranslations("fiche");
  return (
    <div className="mt-2 rounded-md bg-muted/40 p-2 text-sm">
      <div className="mb-1 text-xs font-medium text-muted-foreground">{t("title")}</div>
      {fiche.notes ? <p className="mb-1">{fiche.notes}</p> : null}
      <ul className="space-y-1">
        {fiche.lines.map((line, index) => (
          <li key={line.id ?? index}>{formatLine(line)}</li>
        ))}
      </ul>
    </div>
  );
}
