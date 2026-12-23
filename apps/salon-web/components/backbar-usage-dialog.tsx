"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocationId } from "@/lib/company-util";
import { fetchDefaultVariantId, recordBackbarUsage } from "@/lib/inventory";

type BackbarUsageDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRecorded: () => void;
  productId: string | null;
  productName: string;
  variantId?: string | null;
  currentStock?: number | null;
};

function parsePositiveNumber(value: string): number | null {
  const parsed = Number.parseFloat(value.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

export function BackbarUsageDialog({
  open,
  onOpenChange,
  onRecorded,
  productId,
  productName,
  variantId = null,
  currentStock = null,
}: BackbarUsageDialogProps) {
  const t = useTranslations();
  const locationId = useLocationId();
  const [quantity, setQuantity] = useState("1");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuantity("1");
    setSaving(false);
  }, [open]);

  const handleSave = async () => {
    if (!locationId) {
      toast.error(t("products.backbar.needLocation"));
      return;
    }
    const parsed = parsePositiveNumber(quantity);
    if (parsed == null || !Number.isInteger(parsed)) {
      toast.error(t("products.backbar.invalidQty"));
      return;
    }

    setSaving(true);
    try {
      const resolvedVariantId =
        variantId || (productId ? await fetchDefaultVariantId(productId) : null);
      if (!resolvedVariantId) {
        toast.error(t("products.backbar.missingVariant"));
        return;
      }
      await recordBackbarUsage({
        locationId,
        variantId: resolvedVariantId,
        quantity: parsed,
      });
      toast.success(t("products.backbar.success"));
      onOpenChange(false);
      onRecorded();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("products.backbar.failed"),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="overscroll-contain">
        <DialogHeader>
          <DialogTitle>{t("products.backbar.title")}</DialogTitle>
          <DialogDescription>
            {t("products.backbar.description", { name: productName })}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {typeof currentStock === "number" ? (
            <p className="text-sm text-muted-foreground">
              {t("products.backbar.currentStock")}: {currentStock}
            </p>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="backbar-quantity">{t("products.backbar.quantity")}</Label>
            <Input
              id="backbar-quantity"
              inputMode="decimal"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              className="text-base"
            />
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            {t("common.cancel")}
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={saving}>
            {t("products.backbar.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
