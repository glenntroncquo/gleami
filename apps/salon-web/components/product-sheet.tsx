"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  RiCloseLargeLine,
  RiLoader4Line,
  RiDeleteBinLine,
} from "@remixicon/react";
import { createClient } from "@/lib/supabase/client";
import { inventoryClient } from "@/lib/inventory";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCompanyId } from "@/lib/company-util";
import {
  deleteProduct,
  fetchDefaultVariantCatalog,
  updateDefaultVariantCatalog,
  type ProductKind,
  type ProductUnit,
} from "@/lib/inventory";
import { findProductLineByName, productCategoryLabel } from "@/lib/product-taxonomy";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";

const SELECT_EMPTY = "_empty";

export type ProductEditorProduct = {
  id: string;
  name: string | null;
  sku: string | null;
  description?: string | null;
  price_gross: number | null;
  price_net?: number | null;
  stock_qty: number | null;
  active: boolean | null;
  created_at: string;
  updated_at: string | null;
  barcode?: string | null;
  cost_price?: number | null;
  vat_rate?: number | null;
  company_id?: string | null;
  product_category_id?: string | null;
  product_line_id?: string | null;
  product_category?: { id: string; name: string | null } | null;
  product_line?: { id: string; name: string | null } | null;
  kind?: string | null;
};

type Product = ProductEditorProduct;

interface ProductSheetProps {
  product: ProductEditorProduct | null;
  isOpen: boolean;
  onClose: () => void;
  onRefresh: () => void;
}

export function ProductSheet({
  product,
  isOpen,
  onClose,
  onRefresh,
}: ProductSheetProps) {
  const t = useTranslations();
  const isMobile = useIsMobile();
  const companyId = useCompanyId();

  const [name, setName] = useState<string>("");
  const [sku, setSku] = useState<string>("");
  const [barcode, setBarcode] = useState<string>("");
  const [description, setDescription] = useState<string>("");
  const [priceInclVat, setPriceInclVat] = useState<string>("");
  const [costPrice, setCostPrice] = useState<string>("");
  const [vatRate, setVatRate] = useState<string>("21");
  const [active, setActive] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  type TaxonomyRow = { id: string; name: string | null };
  const [categories, setCategories] = useState<TaxonomyRow[]>([]);
  const [lines, setLines] = useState<TaxonomyRow[]>([]);
  const [productCategoryId, setProductCategoryId] = useState<string | null>(
    null,
  );
  const [productLineId, setProductLineId] = useState<string | null>(null);
  const [addLineOpen, setAddLineOpen] = useState(false);
  const [newLineName, setNewLineName] = useState("");
  const [savingLine, setSavingLine] = useState(false);
  const [lineToDelete, setLineToDelete] = useState<TaxonomyRow | null>(null);
  const [deletingLine, setDeletingLine] = useState(false);
  const [createdProductId, setCreatedProductId] = useState<string | null>(null);
  const [kind, setKind] = useState<ProductKind>("retail");
  const [unitOfMeasure, setUnitOfMeasure] = useState<ProductUnit>("ml");
  const [contentSize, setContentSize] = useState("");

  const loadTaxonomy = useCallback(async () => {
    if (!companyId) return;
    const supabase = createClient();
    const [catRes, lineRes] = await Promise.all([
      supabase
        .from("product_category")
        .select("id, name")
        .eq("is_active", true)
        .or(`company_id.eq.${companyId},company_id.is.null`)
        .order("sort_order", { ascending: true, nullsFirst: false })
        .order("name"),
      supabase
        .from("product_line")
        .select("id, name")
        .eq("company_id", companyId)
        .eq("is_active", true)
        .order("name"),
    ]);
    if (catRes.error) {
      console.error("Error loading categories:", catRes.error);
    } else {
      setCategories((catRes.data || []) as TaxonomyRow[]);
    }
    if (lineRes.error) {
      console.error("Error loading product lines:", lineRes.error);
    } else {
      setLines((lineRes.data || []) as TaxonomyRow[]);
    }
  }, [companyId]);

  useEffect(() => {
    if (!isOpen || !companyId) return;
    void loadTaxonomy();
  }, [isOpen, companyId, loadTaxonomy]);

  // Net (excl. VAT) from inclusive selling price
  const calculateGrossPrice = (
    inclusivePrice: number,
    vatRate: number,
  ): number => {
    return inclusivePrice / (1 + vatRate / 100);
  };

  // Format price - show decimals only if they exist
  const formatPrice = (price: number): string => {
    if (price % 1 === 0) {
      return price.toString();
    }
    return price.toFixed(2);
  };

  /** Show/store only `.` so typing `,` works (number inputs drop commas in many browsers). */
  const normalizePriceFieldInput = (raw: string) => raw.replace(/,/g, ".");

  /** `.` and `,` both work as decimal separators; if both appear, the rightmost is the decimal mark (1.234,56 vs 1,234.56). */
  const parsePriceInput = (raw: string): number => {
    const trimmed = raw.trim().replace(/\s/g, "");
    if (!trimmed) return NaN;
    const lastDot = trimmed.lastIndexOf(".");
    const lastComma = trimmed.lastIndexOf(",");
    let normalized: string;
    if (lastDot >= 0 && lastComma >= 0) {
      if (lastDot > lastComma) {
        normalized = trimmed.replace(/,/g, "");
      } else {
        normalized = trimmed.replace(/\./g, "").replace(",", ".");
      }
    } else {
      normalized = trimmed.replace(",", ".");
    }
    const n = Number.parseFloat(normalized);
    return Number.isFinite(n) ? n : NaN;
  };

  // Selling price is optional (e.g. professional/backbar). When set, it must be >= 0.
  const isFormValid = useMemo(() => {
    if (isLoading || name.trim() === "") return false;
    const trimmed = priceInclVat.trim();
    if (trimmed === "") return true;
    const parsed = parsePriceInput(trimmed);
    return Number.isFinite(parsed) && parsed >= 0;
  }, [isLoading, name, priceInclVat]);

  // Load product data when editing
  const applyProductToForm = (value: Product) => {
    setName(value.name || "");
    setSku(value.sku || "");
    setBarcode(value.barcode || "");
    setDescription(value.description || "");
    setPriceInclVat(
      value.price_gross == null ? "" : formatPrice(value.price_gross),
    );
    setCostPrice(value.cost_price?.toString() || "");
    setVatRate((value.vat_rate ?? 21).toString());
    setActive(value.active ?? true);
    setProductCategoryId(value.product_category_id ?? null);
    setProductLineId(value.product_line_id ?? null);
    setKind(
      value.kind === "professional" || value.kind === "both" ? value.kind : "retail",
    );
    setError(null);
  };

  useEffect(() => {
    if (!isOpen) return;
    setCreatedProductId(null);
    if (product) {
      applyProductToForm(product);
      return;
    }
    resetForm();
    // applyProductToForm / resetForm are stable setters + synchronous helpers
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product, isOpen]);

  useEffect(() => {
    const hydrateProduct = async () => {
      if (!isOpen || !product?.id) return;
      try {
        const supabase = createClient();
        const { data } = await supabase
          .from("product")
          .select("*, product_category(id, name), product_line(id, name)")
          .eq("id", product.id)
          .single();
        if (data) {
          applyProductToForm(data as Product);
        }
      } catch (fetchError) {
        console.error("Error fetching product details:", fetchError);
      }
    };

    void hydrateProduct();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, product?.id]);

  const loadVariantCatalog = useCallback(async () => {
    if (!isOpen || !product?.id) return;
    try {
      const variant = await fetchDefaultVariantCatalog(product.id);
      if (variant) {
        setUnitOfMeasure(variant.unit_of_measure);
        setContentSize(variant.content_size == null ? "" : String(variant.content_size));
      }
    } catch (catalogError) {
      console.error("Error loading product catalog:", catalogError);
    }
  }, [isOpen, product?.id]);

  useEffect(() => {
    void loadVariantCatalog();
  }, [loadVariantCatalog]);

  const resetForm = () => {
    setName("");
    setSku("");
    setBarcode("");
    setDescription("");
    setPriceInclVat("");
    setCostPrice("");
    setVatRate("21");
    setActive(true);
    setProductCategoryId(null);
    setProductLineId(null);
    setError(null);
    setIsLoading(false);
    setAddLineOpen(false);
    setNewLineName("");
    setCreatedProductId(null);
    setKind("retail");
    setUnitOfMeasure("ml");
    setContentSize("");
  };

  const handleInclVatPriceChange = (value: string) => {
    setPriceInclVat(normalizePriceFieldInput(value));
  };

  const handleVatRateChange = (value: string) => {
    setVatRate(normalizePriceFieldInput(value));
  };

  const persistProduct = async (): Promise<string | null> => {
    const db = inventoryClient();
    if (!companyId) {
      toast.error(t("products.error.productCreateFailed"));
      return null;
    }

    const priceTrimmed = priceInclVat.trim();
    const inclParsed = priceTrimmed === "" ? null : parsePriceInput(priceInclVat);
    const vatNum = parseFloat(normalizePriceFieldInput(vatRate)) || 21;
    const netParsed =
      inclParsed == null || !Number.isFinite(inclParsed)
        ? null
        : calculateGrossPrice(inclParsed, vatNum);

    const productData = {
      name: name.trim(),
      sku: sku.trim() || null,
      barcode: barcode.trim() || null,
      description: description.trim() || null,
      price_gross: inclParsed != null && Number.isFinite(inclParsed) ? inclParsed : null,
      price_net: netParsed,
      cost_price: costPrice ? parsePriceInput(costPrice) : null,
      vat_rate: vatNum,
      active: active,
      company_id: companyId,
      updated_at: new Date().toISOString(),
      product_category_id: productCategoryId,
      product_line_id: productLineId,
      kind,
    };

    const existingId = product?.id ?? createdProductId;
    if (existingId) {
      const { company_id: _companyId, ...updateData } = productData;
      void _companyId;
      const { error } = await db
        .from("product")
        .update(updateData)
        .eq("id", existingId);
      if (error) {
        console.error("Error updating product:", error);
        toast.error(t("products.error.productUpdateFailed"));
        return null;
      }
      return existingId;
    }

    const { data, error } = await db
      .from("product")
      .insert({
        ...productData,
        stock_qty: 0,
        created_at: new Date().toISOString(),
      })
      .select("id")
      .single();

    const createdId = (data as { id?: string } | null)?.id;
    if (error || !createdId) {
      console.error("Error creating product:", error);
      toast.error(t("products.error.productCreateFailed"));
      return null;
    }
    setCreatedProductId(createdId);
    return createdId;
  };

  const handleSave = async () => {
    setError(null);
    setIsLoading(true);

    try {
      const savedId = await persistProduct();
      if (!savedId) {
        setIsLoading(false);
        return;
      }
      await updateDefaultVariantCatalog(savedId, {
        unitOfMeasure,
        contentSize: contentSize.trim() ? Number(contentSize.replace(",", ".")) : null,
        trackInventory: true,
      });

      toast.success(
        product?.id
          ? t("products.success.productUpdated")
          : t("products.success.productCreated"),
      );

      // Refresh the products list
      onRefresh();

      // Close the sheet
      setIsLoading(false);
      handleClose();
    } catch (error) {
      console.error("Error saving product:", error);
      toast.error(t("common.errorOccurred"));
      setIsLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!product?.id) {
      toast.error(t("products.error.productDeleteFailed"));
      return;
    }

    try {
      setIsLoading(true);
      await deleteProduct(product.id);

      toast.success(t("products.success.productDeleted"));

      // Refresh the products list
      onRefresh();

      // Close the sheet
      setIsLoading(false);
      handleClose();
    } catch (error) {
      console.error("Error deleting product:", error);
      toast.error(t("products.error.productDeleteFailed"));
      setIsLoading(false);
    }
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleCreateProductLine = async () => {
    if (savingLine) return;
    const trimmed = newLineName.trim();
    if (!trimmed || !companyId) {
      toast.error(t("products.addLine.validation"));
      return;
    }
    setSavingLine(true);
    try {
      const supabase = createClient();
      const { data: allLines, error: linesError } = await supabase
        .from("product_line")
        .select("id, name, is_active")
        .eq("company_id", companyId);
      if (linesError) throw linesError;

      const existing = findProductLineByName(allLines ?? [], trimmed);
      if (existing) {
        if (!existing.is_active) {
          const { error: activateError } = await supabase
            .from("product_line")
            .update({ is_active: true })
            .eq("id", existing.id);
          if (activateError) throw activateError;
        }
        setNewLineName("");
        setAddLineOpen(false);
        await loadTaxonomy();
        setProductLineId(existing.id);
        return;
      }

      const { data, error } = await supabase
        .from("product_line")
        .insert({
          name: trimmed,
          company_id: companyId,
          is_active: true,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .select("id, name")
        .single();

      if (error) {
        console.error("Error creating product line:", error);
        toast.error(t("products.addLine.error"));
        setSavingLine(false);
        return;
      }

      toast.success(t("products.addLine.success"));
      setNewLineName("");
      setAddLineOpen(false);
      await loadTaxonomy();
      if (data?.id) {
        setProductLineId(data.id);
      }
    } catch (e) {
      console.error(e);
      toast.error(t("products.addLine.error"));
    } finally {
      setSavingLine(false);
    }
  };

  const handleDeleteProductLine = async (line: TaxonomyRow) => {
    setDeletingLine(true);
    try {
      // RLS skips a row it does not allow without an error, so ask for the row back.
      const { error } = await createClient()
        .from("product_line")
        .delete()
        .eq("id", line.id)
        .select("id")
        .single();
      if (error) throw error;
      setLines((current) => current.filter((item) => item.id !== line.id));
      setProductLineId((current) => (current === line.id ? null : current));
      toast.success(t("products.deleteLine.success"));
      onRefresh();
    } catch (e) {
      console.error("Error deleting product line:", e);
      toast.error(t("products.deleteLine.error"));
    } finally {
      setDeletingLine(false);
    }
  };

  const selectedLine = lines.find((line) => line.id === productLineId);

  return (
    <Sheet open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={`[&>button:first-of-type]:hidden ${
          isMobile
            ? "h-[90vh] max-h-[90vh] w-full max-w-full rounded-t-xl border-t-2 border-t-gray-200 bg-white/95 backdrop-blur-sm"
            : "w-full sm:w-[480px] sm:max-w-[480px] sm:top-4 sm:bottom-4 sm:right-4 sm:h-auto sm:max-h-[calc(100vh-2rem)] sm:rounded-2xl sm:border sm:border-border sm:overflow-hidden"
        }`}
      >
        <div className="border-b-1">
          {isMobile && (
            <div className="flex justify-center pt-3 pb-2">
              <div className="w-12 h-1 bg-gray-300 rounded-full"></div>
            </div>
          )}
          <SheetHeader>
            <div className="flex justify-between w-full p-4">
              <SheetTitle className="text-xl font-bold">
                {product?.id ? t("products.edit") : t("products.create")}
              </SheetTitle>

              <Button
                variant="ghost"
                size="icon"
                onClick={handleClose}
                className="h-6 w-6 text-gray-500"
                aria-label="Close"
              >
                <RiCloseLargeLine size={20} />
              </Button>
            </div>
          </SheetHeader>
        </div>

        {error && (
          <div className="bg-destructive/15 text-destructive rounded-md px-3 py-2 text-sm mx-4">
            {error}
          </div>
        )}

        <div
          className={`grid gap-4 overflow-y-auto ${
            isMobile ? "px-4 pb-4" : "p-4"
          }`}
          style={{
            maxHeight: isMobile ? "calc(90vh - 200px)" : "calc(100vh - 200px)",
          }}
        >
          <div className="*:not-first:mt-1.5">
            <Label htmlFor="product-name">
              {t("products.form.name")} <span className="text-red-500">*</span>
            </Label>
            <Input
              id="product-name"
              type="text"
              placeholder={t("products.form.namePlaceholder")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="text-base"
            />
          </div>

          <div className="*:not-first:mt-1.5">
            <Label htmlFor="product-sku">{t("products.form.sku")}</Label>
            <Input
              id="product-sku"
              type="text"
              placeholder={t("products.form.skuPlaceholder")}
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              className="text-base"
            />
          </div>

          <div className="*:not-first:mt-1.5">
            <Label htmlFor="product-barcode">
              {t("products.form.barcode")}
            </Label>
            <Input
              id="product-barcode"
              type="text"
              placeholder={t("products.form.barcodePlaceholder")}
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              className="text-base"
            />
          </div>

          <div className="*:not-first:mt-1.5">
            <Label htmlFor="product-kind">{t("products.form.kind")}</Label>
            <Select value={kind} onValueChange={(value) => setKind(value as ProductKind)}>
              <SelectTrigger id="product-kind" className="w-full text-base">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="retail">{t("products.form.kindRetail")}</SelectItem>
                <SelectItem value="professional">{t("products.form.kindProfessional")}</SelectItem>
                <SelectItem value="both">{t("products.form.kindBoth")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="*:not-first:mt-1.5">
              <Label htmlFor="product-unit">{t("products.form.unit")}</Label>
              <Select
                value={unitOfMeasure}
                onValueChange={(value) => setUnitOfMeasure(value as ProductUnit)}
              >
                <SelectTrigger id="product-unit" className="w-full text-base">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="piece">{t("products.form.unitPiece")}</SelectItem>
                  <SelectItem value="ml">{t("products.form.unitMl")}</SelectItem>
                  <SelectItem value="g">{t("products.form.unitG")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="*:not-first:mt-1.5">
              <Label htmlFor="product-content-size">{t("products.form.contentSize")}</Label>
              <Input
                id="product-content-size"
                inputMode="decimal"
                value={contentSize}
                onChange={(e) => setContentSize(e.target.value)}
                className="text-base"
              />
            </div>
          </div>

          <div className="*:not-first:mt-1.5">
            <Label htmlFor="product-category">
              {t("products.form.productCategory")}
            </Label>
            <Select
              value={productCategoryId ?? SELECT_EMPTY}
              onValueChange={(v) =>
                setProductCategoryId(v === SELECT_EMPTY ? null : v)
              }
            >
              <SelectTrigger id="product-category" className="w-full text-base">
                <SelectValue
                  placeholder={t("products.form.productCategoryPlaceholder")}
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SELECT_EMPTY}>
                  {t("products.form.noneOption")}
                </SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {productCategoryLabel(c.name, t, t("common.unknown"))}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-end gap-2">
              <div className="*:not-first:mt-1.5 min-w-0 flex-1">
                <Label htmlFor="product-line">
                  {t("products.form.productLine")}
                </Label>
                <Select
                  value={productLineId ?? SELECT_EMPTY}
                  onValueChange={(v) =>
                    setProductLineId(v === SELECT_EMPTY ? null : v)
                  }
                >
                  <SelectTrigger id="product-line" className="w-full text-base">
                    <SelectValue
                      placeholder={t("products.form.productLinePlaceholder")}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={SELECT_EMPTY}>
                      {t("products.form.noneOption")}
                    </SelectItem>
                    {lines.map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.name || t("common.unknown")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {selectedLine && (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  onClick={() => setLineToDelete(selectedLine)}
                  disabled={deletingLine}
                  aria-label={t("products.deleteLine.title")}
                >
                  <RiDeleteBinLine size={16} aria-hidden="true" />
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => setAddLineOpen(true)}
              >
                {t("products.addLine.trigger")}
              </Button>
            </div>
          </div>

          <AlertDialog
            open={lineToDelete !== null}
            onOpenChange={(open) => !open && setLineToDelete(null)}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("products.deleteLine.title")}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t("products.deleteLine.message", {
                    line: lineToDelete?.name || t("common.unknown"),
                  })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    if (lineToDelete) void handleDeleteProductLine(lineToDelete);
                  }}
                >
                  {t("common.delete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <Dialog open={addLineOpen} onOpenChange={setAddLineOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("products.addLine.title")}</DialogTitle>
              </DialogHeader>
              <div className="*:not-first:mt-1.5">
                <Label htmlFor="new-product-line-name">
                  {t("products.addLine.nameLabel")}
                </Label>
                <Input
                  id="new-product-line-name"
                  value={newLineName}
                  onChange={(e) => setNewLineName(e.target.value)}
                  placeholder={t("products.addLine.namePlaceholder")}
                  className="text-base"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleCreateProductLine();
                    }
                  }}
                />
              </div>
              <DialogFooter className="gap-2 sm:gap-0">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setAddLineOpen(false);
                    setNewLineName("");
                  }}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  onClick={() => void handleCreateProductLine()}
                  disabled={savingLine || !newLineName.trim()}
                >
                  {savingLine ? (
                    <RiLoader4Line className="size-4 animate-spin" />
                  ) : (
                    t("common.save")
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <div className="grid grid-cols-2 gap-4">
            <div className="*:not-first:mt-1.5">
              <Label htmlFor="product-cost">{t("products.form.costPrice")}</Label>
              <Input
                id="product-cost"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                value={costPrice}
                onChange={(e) =>
                  setCostPrice(normalizePriceFieldInput(e.target.value))
                }
                className="text-base"
              />
            </div>
            <div className="*:not-first:mt-1.5">
              <Label htmlFor="product-price-incl-vat">
                {t("products.form.priceInclVat")}
              </Label>
              <Input
                id="product-price-incl-vat"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                value={priceInclVat}
                onChange={(e) => handleInclVatPriceChange(e.target.value)}
                className="text-base"
              />
            </div>
          </div>

          <div className="*:not-first:mt-1.5">
            <Label htmlFor="product-vat">{t("products.form.vatRate")}</Label>
            <Input
              id="product-vat"
              type="number"
              step="0.01"
              placeholder="21.00"
              value={vatRate}
              onChange={(e) => handleVatRateChange(e.target.value)}
              className="text-base [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none [-moz-appearance:textfield]"
            />
          </div>

          <div className="flex items-center justify-between">
            <Label htmlFor="product-active" className="cursor-pointer">
              {t("products.form.active")}
            </Label>
            <Switch
              id="product-active"
              checked={active}
              onCheckedChange={setActive}
            />
          </div>
        </div>

        <SheetFooter
          className={`flex-row sm:justify-between ${
            isMobile ? "px-4 pb-6" : ""
          }`}
        >
          {product?.id && (
            <Button
              variant="outline"
              size="icon"
              onClick={handleDelete}
              disabled={isLoading}
              aria-label="Delete"
            >
              {isLoading ? (
                <RiLoader4Line
                  size={16}
                  className="animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <RiDeleteBinLine size={16} aria-hidden="true" />
              )}
            </Button>
          )}
          <div
            className={`flex flex-1 justify-end gap-2 ${
              isMobile ? "gap-3" : ""
            }`}
          >
            <Button variant="outline" onClick={handleClose}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="default"
              onClick={handleSave}
              disabled={!isFormValid}
              className="min-w-20"
            >
              {isLoading ? (
                <RiLoader4Line size={16} className="animate-spin mr-2" />
              ) : null}
              {t("common.save")}
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
