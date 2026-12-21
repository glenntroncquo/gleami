"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { PlusIcon, Trash2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useCompanyId, useLocationId } from "@/lib/company-util";
import { fetchDefaultVariants, inventoryClient, recordPurchaseReceipt } from "@/lib/inventory";

type Supplier = {
  id: string;
  name: string;
};

type ProductOption = {
  id: string;
  name: string;
  variantId: string;
};

type ReceiveLine = {
  key: string;
  variantId: string;
  quantity: string;
  cost: string;
};

type ReceiveProductsSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReceived: () => void;
  initialProductId?: string | null;
};

function newLine(): ReceiveLine {
  return {
    key: crypto.randomUUID(),
    variantId: "",
    quantity: "1",
    cost: "",
  };
}

function parsePositiveNumber(value: string): number | null {
  const parsed = Number.parseFloat(value.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

function parseOptionalCost(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number.parseFloat(value.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

export function ReceiveProductsSheet({
  open,
  onOpenChange,
  onReceived,
  initialProductId = null,
}: ReceiveProductsSheetProps) {
  const t = useTranslations();
  const companyId = useCompanyId();
  const locationId = useLocationId();
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState("");
  const [addingSupplierSaving, setAddingSupplierSaving] = useState(false);
  const [lines, setLines] = useState<ReceiveLine[]>([newLine()]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !companyId) return;
    let cancelled = false;
    void (async () => {
      const db = inventoryClient();
      const [supplierRes, productRes, variants] = await Promise.all([
        db
          .from("supplier")
          .select("id, name")
          .eq("company_id", companyId)
          .order("name"),
        db
          .from("product")
          .select("id, name")
          .eq("company_id", companyId)
          .order("name"),
        fetchDefaultVariants(companyId),
      ]);
      if (cancelled) return;
      if (supplierRes.error) {
        console.error("Error loading suppliers:", supplierRes.error);
      }
      setSuppliers((supplierRes.data || []) as Supplier[]);
      const variantByProduct = new Map(
        variants.map((variant) => [variant.product_id, variant.id]),
      );
      setProducts(
        ((productRes.data || []) as Array<{ id: string; name: string | null }>)
          .map((product) => ({
            id: product.id,
            name: product.name || product.id.slice(0, 8),
            variantId: variantByProduct.get(product.id) || "",
          }))
          .filter((product) => product.variantId),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, open]);

  useEffect(() => {
    if (!open) return;
    setSupplierId("");
    setAddingSupplier(false);
    setNewSupplierName("");
    setAddingSupplierSaving(false);
    setLines([newLine()]);
    setSaving(false);
  }, [open]);

  useEffect(() => {
    if (!open || !initialProductId) return;
    const variantId =
      products.find((product) => product.id === initialProductId)?.variantId ?? "";
    if (!variantId) return;
    setLines((current) => {
      if (current.length !== 1 || current[0]?.variantId) return current;
      return [{ ...current[0], variantId }];
    });
  }, [open, initialProductId, products]);

  const updateLine = (key: string, patch: Partial<ReceiveLine>) => {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  };

  const handleAddSupplier = async () => {
    if (!companyId) return;
    const name = newSupplierName.trim();
    if (!name) {
      toast.error(t("purchasing.supplierNameRequired"));
      return;
    }
    const existing = suppliers.find(
      (supplier) => supplier.name.toLowerCase() === name.toLowerCase(),
    );
    if (existing) {
      setSupplierId(existing.id);
      setAddingSupplier(false);
      setNewSupplierName("");
      return;
    }

    setAddingSupplierSaving(true);
    try {
      const db = inventoryClient();
      const { data, error } = await db
        .from("supplier")
        .insert({
          company_id: companyId,
          name,
        })
        .select("id, name")
        .single();
      const created = data as Supplier | null;
      if (error || !created?.id) {
        toast.error(error?.message || t("purchasing.saveFailed"));
        return;
      }
      setSuppliers((current) =>
        [...current, created].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setSupplierId(created.id);
      setAddingSupplier(false);
      setNewSupplierName("");
      toast.success(t("purchasing.supplierCreated"));
    } finally {
      setAddingSupplierSaving(false);
    }
  };

  const handleSave = async () => {
    if (!companyId || !locationId) {
      toast.error(t("products.receive.needLocation"));
      return;
    }
    if (!supplierId) {
      toast.error(t("purchasing.supplierNameRequired"));
      return;
    }

    const prepared = lines.map((line) => ({
      variantId: line.variantId,
      quantity: parsePositiveNumber(line.quantity),
      cost: parseOptionalCost(line.cost),
      costRaw: line.cost.trim(),
    }));
    if (
      prepared.length === 0 ||
      prepared.some(
        (line) =>
          !line.variantId ||
          line.quantity == null ||
          (line.costRaw !== "" && line.cost == null),
      )
    ) {
      toast.error(t("products.receive.required"));
      return;
    }

    setSaving(true);
    try {
      await recordPurchaseReceipt({
        locationId,
        supplierId,
        lines: prepared.map((line) => ({
          variant_id: line.variantId,
          quantity: line.quantity as number,
          unit_cost: line.cost,
        })),
      });

      toast.success(t("products.receive.success"));
      onOpenChange(false);
      onReceived();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("purchasing.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="sm:top-4 sm:bottom-4 sm:right-4 sm:h-auto sm:max-h-[calc(100vh-2rem)] sm:rounded-2xl sm:border sm:border-border sm:overflow-hidden"
      >
        <SheetHeader>
          <SheetTitle>{t("products.receive.title")}</SheetTitle>
        </SheetHeader>
        <div
          className="grid gap-4 overflow-y-auto p-4"
          style={{ maxHeight: "calc(100vh - 200px)" }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="receive-supplier">{t("purchasing.supplier")}</Label>
            <div className="flex items-center gap-2">
              <Select value={supplierId} onValueChange={setSupplierId}>
                <SelectTrigger id="receive-supplier" className="w-full">
                  <SelectValue placeholder={t("products.receive.supplierPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {suppliers.map((supplier) => (
                    <SelectItem key={supplier.id} value={supplier.id}>
                      {supplier.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => {
                  setAddingSupplier(true);
                  setNewSupplierName("");
                }}
                aria-label={t("purchasing.addSupplier")}
              >
                <PlusIcon className="h-4 w-4" />
              </Button>
            </div>
            {addingSupplier ? (
              <div className="space-y-2">
                <Input
                  value={newSupplierName}
                  onChange={(event) => setNewSupplierName(event.target.value)}
                  placeholder={t("common.name")}
                  autoComplete="off"
                  className="text-base"
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void handleAddSupplier();
                    }
                  }}
                />
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setAddingSupplier(false);
                      setNewSupplierName("");
                    }}
                    disabled={addingSupplierSaving}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button
                    type="button"
                    onClick={() => void handleAddSupplier()}
                    disabled={addingSupplierSaving || !newSupplierName.trim()}
                  >
                    {t("common.save")}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          <div className="space-y-3">
            {lines.map((line, index) => (
              <div key={line.key} className="space-y-3 rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">
                    {t("purchasing.product")} {index + 1}
                  </p>
                  {lines.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() =>
                        setLines((current) =>
                          current.filter((item) => item.key !== line.key),
                        )
                      }
                      aria-label={t("products.receive.removeLine")}
                    >
                      <Trash2Icon className="h-4 w-4" />
                    </Button>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label>{t("purchasing.product")}</Label>
                  <Select
                    value={line.variantId}
                    onValueChange={(value) =>
                      updateLine(line.key, { variantId: value })
                    }
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder={t("purchasing.product")} />
                    </SelectTrigger>
                    <SelectContent>
                      {products.map((product) => (
                        <SelectItem key={product.variantId} value={product.variantId}>
                          {product.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor={`receive-qty-${line.key}`}>
                      {t("products.receive.quantity")}
                    </Label>
                    <Input
                      id={`receive-qty-${line.key}`}
                      inputMode="decimal"
                      value={line.quantity}
                      onChange={(event) =>
                        updateLine(line.key, { quantity: event.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`receive-cost-${line.key}`}>
                      {t("products.form.costPrice")}
                    </Label>
                    <Input
                      id={`receive-cost-${line.key}`}
                      inputMode="decimal"
                      value={line.cost}
                      onChange={(event) =>
                        updateLine(line.key, { cost: event.target.value })
                      }
                    />
                  </div>
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => setLines((current) => [...current, newLine()])}
            >
              <PlusIcon className="mr-2 h-4 w-4" />
              {t("products.receive.addLine")}
            </Button>
          </div>
        </div>
        <SheetFooter className="flex-row sm:justify-between">
          <div className="flex flex-1 justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="min-w-20"
            >
              {t("products.receive.save")}
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
