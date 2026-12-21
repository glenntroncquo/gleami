"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { AppSidebar } from "@/components/app-sidebar";
import { SidebarInset } from "@/components/ui/sidebar";
import { ProtectedRoute } from "@/components/protected-route";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCompanyId, useLocationId } from "@/lib/company-util";
import { fetchDefaultVariants, inventoryClient, recordPurchaseReceipt } from "@/lib/inventory";
import { InventoryOperations } from "@/components/inventory-operations";
import { createClient } from "@/lib/supabase/client";
import {
  PAGE_FETCH_TIMEOUT_MS,
  startFailClosedLoad,
  withTimeout,
} from "@/lib/async/fail-closed";

type Supplier = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
};

type PurchaseOrder = {
  id: string;
  supplier_id: string;
  created_at: string;
  notes: string | null;
};

type PurchaseOrderLine = {
  id: string;
  purchase_order_id: string;
  variant_id: string;
  quantity: number;
  unit_cost: number | null;
};

type ProductOption = {
  id: string;
  name: string | null;
  variantId: string;
};

export default function PurchasingPage() {
  const t = useTranslations();
  const companyId = useCompanyId();
  const locationId = useLocationId();
  const [loading, setLoading] = useState(true);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [lines, setLines] = useState<PurchaseOrderLine[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [supplierName, setSupplierName] = useState("");
  const [supplierEmail, setSupplierEmail] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  const [poOpen, setPoOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState("");
  const [poVariantId, setPoVariantId] = useState("");
  const [poQty, setPoQty] = useState("1");
  const [poCost, setPoCost] = useState("");
  const [savingPo, setSavingPo] = useState(false);

  const supplierNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const supplier of suppliers) map[supplier.id] = supplier.name;
    return map;
  }, [suppliers]);

  const productNameByVariant = useMemo(() => {
    const map: Record<string, string> = {};
    for (const product of products) {
      map[product.variantId] = product.name || product.id.slice(0, 8);
    }
    return map;
  }, [products]);

  const loadData = useCallback(async () => {
    if (!companyId) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const db = inventoryClient();
      const [supplierRes, poRes, productRes, variants] = await withTimeout(
        Promise.all([
          db
            .from("supplier")
            .select("id, name, email, phone")
            .eq("company_id", companyId)
            .order("name"),
          db
            .from("purchase_order")
            .select("id, supplier_id, created_at, notes, location_id")
            .eq("company_id", companyId)
            .order("created_at", { ascending: false }),
          db
            .from("product")
            .select("id, name")
            .eq("company_id", companyId)
            .order("name"),
          fetchDefaultVariants(companyId),
        ]),
        PAGE_FETCH_TIMEOUT_MS,
        "purchasing",
      );

      setSuppliers((supplierRes.data || []) as Supplier[]);
      const poRows = ((poRes.data || []) as Array<PurchaseOrder & { location_id: string }>).filter(
        (row) => !locationId || row.location_id === locationId,
      );
      setOrders(poRows);

      const poIds = poRows.map((row) => row.id);
      if (poIds.length > 0) {
        const lineRes = await db
          .from("purchase_order_line")
          .select(
            "id, purchase_order_id, variant_id, quantity, unit_cost",
          )
          .in("purchase_order_id", poIds);
        setLines((lineRes.data || []) as PurchaseOrderLine[]);
      } else {
        setLines([]);
      }

      const variantByProduct = new Map(
        variants.map((variant) => [variant.product_id, variant.id]),
      );
      setProducts(
        ((productRes.data || []) as Array<{ id: string; name: string | null }>)
          .map((product) => ({
            id: product.id,
            name: product.name,
            variantId: variantByProduct.get(product.id) || "",
          }))
          .filter((product) => product.variantId),
      );
    } catch (error) {
      console.error("Error loading purchasing:", error);
      toast.error(t("common.errors.failedToFetch"));
    } finally {
      setLoading(false);
    }
  }, [companyId, locationId, t]);

  useEffect(() => {
    return startFailClosedLoad(setLoading, loadData, { label: "purchasing" });
  }, [loadData]);

  const handleCreateSupplier = async () => {
    if (!companyId || !supplierName.trim()) {
      toast.error(t("purchasing.supplierNameRequired"));
      return;
    }
    const db = inventoryClient();
    const { error } = await db.from("supplier").insert({
      company_id: companyId,
      name: supplierName.trim(),
      email: supplierEmail.trim() || null,
      phone: supplierPhone.trim() || null,
    });
    if (error) {
      toast.error(error.message || t("purchasing.saveFailed"));
      return;
    }
    toast.success(t("purchasing.supplierCreated"));
    setSupplierOpen(false);
    setSupplierName("");
    setSupplierEmail("");
    setSupplierPhone("");
    await loadData();
  };

  const handleCreatePo = async () => {
    if (!companyId || !locationId || !poSupplierId || !poVariantId) {
      toast.error(t("purchasing.poRequired"));
      return;
    }
    const qty = Number.parseFloat(poQty.replace(",", "."));
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error(t("purchasing.poRequired"));
      return;
    }
    const cost = poCost.trim()
      ? Number.parseFloat(poCost.replace(",", "."))
      : null;
    setSavingPo(true);
    try {
      await recordPurchaseReceipt({
        locationId,
        supplierId: poSupplierId,
        lines: [
          {
            variant_id: poVariantId,
            quantity: qty,
            unit_cost: Number.isFinite(cost as number) ? cost : null,
          },
        ],
      });
      toast.success(t("purchasing.poCreated"));
      setPoOpen(false);
      setPoQty("1");
      setPoCost("");
      await loadData();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("purchasing.saveFailed"));
    } finally {
      setSavingPo(false);
    }
  };

  return (
    <ProtectedRoute>
      <AppSidebar />
      <SidebarInset>
        <div className="flex flex-1 flex-col gap-6 p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-3xl font-bold">{t("purchasing.title")}</h1>
              <p className="text-muted-foreground">
                {t("purchasing.description")}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setSupplierOpen(true)}>
                {t("purchasing.addSupplier")}
              </Button>
              <Button
                onClick={() => setPoOpen(true)}
                disabled={!locationId || suppliers.length === 0}
              >
                {t("purchasing.addPo")}
              </Button>
            </div>
          </div>

          {loading ? (
            <div className="flex h-64 items-center justify-center text-muted-foreground">
              {t("common.loading")}
            </div>
          ) : (
            <Tabs defaultValue="orders">
              <TabsList>
                <TabsTrigger value="orders">{t("purchasing.tabs.orders")}</TabsTrigger>
                <TabsTrigger value="suppliers">
                  {t("purchasing.tabs.suppliers")}
                </TabsTrigger>
              </TabsList>
              <TabsContent value="suppliers" className="mt-4">
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("common.name")}</TableHead>
                        <TableHead>{t("common.email")}</TableHead>
                        <TableHead>{t("common.phone")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {suppliers.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={3} className="h-24 text-center">
                            {t("purchasing.noSuppliers")}
                          </TableCell>
                        </TableRow>
                      ) : (
                        suppliers.map((supplier) => (
                          <TableRow key={supplier.id}>
                            <TableCell>{supplier.name}</TableCell>
                            <TableCell>{supplier.email || "—"}</TableCell>
                            <TableCell>{supplier.phone || "—"}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </TabsContent>
              <TabsContent value="orders" className="mt-4 space-y-4">
                {orders.length === 0 ? (
                  <p className="text-muted-foreground">{t("purchasing.noOrders")}</p>
                ) : (
                  orders.map((order) => {
                    const orderLines = lines.filter(
                      (line) => line.purchase_order_id === order.id,
                    );
                    return (
                      <div key={order.id} className="rounded-lg border p-4 space-y-3">
                        <div>
                          <p className="font-medium">
                            {supplierNameById[order.supplier_id] ||
                              t("common.unknown")}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {new Date(order.created_at).toLocaleString()}
                          </p>
                        </div>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>{t("common.name")}</TableHead>
                              <TableHead>{t("purchasing.quantity")}</TableHead>
                              <TableHead>{t("products.form.costPrice")}</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {orderLines.map((line) => (
                              <TableRow key={line.id}>
                                <TableCell>
                                  {productNameByVariant[line.variant_id] ||
                                    line.variant_id.slice(0, 8)}
                                </TableCell>
                                <TableCell>{line.quantity}</TableCell>
                                <TableCell>
                                  {line.unit_cost == null ? "—" : line.unit_cost}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    );
                  })
                )}
              </TabsContent>
            </Tabs>
          )}
          {locationId ? <InventoryOperations /> : null}
        </div>
      </SidebarInset>

      <Dialog open={supplierOpen} onOpenChange={setSupplierOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("purchasing.addSupplier")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <div>
              <Label>{t("common.name")}</Label>
              <Input
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
              />
            </div>
            <div>
              <Label>{t("common.email")}</Label>
              <Input
                value={supplierEmail}
                onChange={(e) => setSupplierEmail(e.target.value)}
              />
            </div>
            <div>
              <Label>{t("common.phone")}</Label>
              <Input
                value={supplierPhone}
                onChange={(e) => setSupplierPhone(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSupplierOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void handleCreateSupplier()}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={poOpen} onOpenChange={setPoOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("purchasing.addPo")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <div>
              <Label>{t("purchasing.supplier")}</Label>
              <Select value={poSupplierId} onValueChange={setPoSupplierId}>
                <SelectTrigger>
                  <SelectValue placeholder={t("purchasing.supplier")} />
                </SelectTrigger>
                <SelectContent>
                  {suppliers.map((supplier) => (
                    <SelectItem key={supplier.id} value={supplier.id}>
                      {supplier.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{t("purchasing.product")}</Label>
              <Select value={poVariantId} onValueChange={setPoVariantId}>
                <SelectTrigger>
                  <SelectValue placeholder={t("purchasing.product")} />
                </SelectTrigger>
                <SelectContent>
                  {products.map((product) => (
                    <SelectItem key={product.variantId} value={product.variantId}>
                      {product.name || t("common.unknown")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>{t("purchasing.quantity")}</Label>
              <Input value={poQty} onChange={(e) => setPoQty(e.target.value)} />
            </div>
            <div>
              <Label>{t("products.form.costPrice")}</Label>
              <Input value={poCost} onChange={(e) => setPoCost(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPoOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void handleCreatePo()} disabled={savingPo}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ProtectedRoute>
  );
}
