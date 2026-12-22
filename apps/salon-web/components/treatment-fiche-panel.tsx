"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

const TYPED_PRODUCT = "_typed";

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
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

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
        setLines(draftLinesFromFiche(fiche));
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
      <div className="rounded-md border p-3 text-sm text-muted-foreground">
        {t("needsClient")}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div>
        <div className="font-medium">{t("title")}</div>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>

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
        <p className="text-sm text-muted-foreground">{t("loading")}</p>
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

          {lines.map((line, index) => (
            <div key={index} className="space-y-2 rounded-md border p-3">
              <div className="space-y-1.5">
                <Label>{t("product")}</Label>
                <Select
                  value={line.productId ?? TYPED_PRODUCT}
                  onValueChange={(value) => {
                    if (value === TYPED_PRODUCT) {
                      updateLine(index, { productId: null });
                      return;
                    }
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
                    <SelectItem value={TYPED_PRODUCT}>{t("typedProduct")}</SelectItem>
                    {products.map((product) => (
                      <SelectItem key={product.id} value={product.id}>
                        {product.name || t("unnamedProduct")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {!line.productId ? (
                <div className="space-y-1.5">
                  <Label htmlFor={`fiche-product-name-${index}`}>{t("typedName")}</Label>
                  <Input
                    id={`fiche-product-name-${index}`}
                    value={line.productName}
                    onChange={(event) => updateLine(index, { productName: event.target.value })}
                    placeholder={t("typedNamePlaceholder")}
                  />
                </div>
              ) : null}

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

              {lines.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}
                >
                  {t("removeLine")}
                </Button>
              ) : null}
            </div>
          ))}

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setLines((current) => [...current, emptyFicheLine()])}
            >
              {t("addLine")}
            </Button>
            {previous ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setNotes(previous.notes ?? "");
                  setLines(draftLinesFromFiche(previous));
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
