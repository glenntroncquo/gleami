"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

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
import { useCompanyId, useLocationId } from "@/lib/company-util";
import {
  applyStockCount,
  fetchCountCatalog,
  fetchDefaultVariants,
  findVariantByCode,
  inventoryClient,
  recordBackbarUsage,
  useBarcodeWedge,
  type CountCatalogItem,
} from "@/lib/inventory";
import { createClient } from "@/lib/supabase/client";
import { callUntypedRpc } from "@/lib/supabase/untyped-rpc";
import { fetchCompanyLocations } from "@/lib/location";

type Option = { id: string; name: string };

type CountLine = CountCatalogItem & {
  counted: number | null;
};

function formatDelta(value: number) {
  return value > 0 ? `+${value}` : String(value);
}

export function InventoryOperations() {
  const t = useTranslations("purchasing");
  const companyId = useCompanyId();
  const locationId = useLocationId();
  const [products, setProducts] = useState<Option[]>([]);
  const [locations, setLocations] = useState<Option[]>([]);
  const [variantId, setVariantId] = useState("");
  const [toLocationId, setToLocationId] = useState("");
  const [qty, setQty] = useState("1");
  const [countCode, setCountCode] = useState("");
  const [counting, setCounting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [countUnscannedAsZero, setCountUnscannedAsZero] = useState(false);
  const [countLines, setCountLines] = useState<CountLine[]>([]);
  const [unknownCodes, setUnknownCodes] = useState<string[]>([]);
  const [applyKey, setApplyKey] = useState<string | null>(null);
  const [backbarQty, setBackbarQty] = useState("10");

  useEffect(() => {
    if (!companyId) return;
    void (async () => {
      const variants = await fetchDefaultVariants(companyId);
      const supabase = createClient();
      const db = inventoryClient();
      const { data: productRows } = await db
        .from("product")
        .select("id, name")
        .eq("company_id", companyId);
      const nameByProduct = new Map(
        ((productRows || []) as Array<{ id: string; name: string | null }>).map((row) => [
          row.id,
          row.name || row.id.slice(0, 8),
        ]),
      );
      setProducts(
        variants.map((variant) => ({
          id: variant.id,
          name: nameByProduct.get(variant.product_id) || variant.id.slice(0, 8),
        })),
      );
      const rows = await fetchCompanyLocations(supabase as never, companyId);
      setLocations(rows.map((row) => ({ id: row.id, name: row.name || row.id.slice(0, 8) })));
    })();
  }, [companyId]);

  const createTransfer = async () => {
    if (!companyId || !locationId || !toLocationId || !variantId) {
      toast.error(t("transferRequired"));
      return;
    }
    const supabase = createClient();
    const db = inventoryClient();
    const { data, error } = await db
      .from("stock_transfer")
      .insert({
        company_id: companyId,
        from_location_id: locationId,
        to_location_id: toLocationId,
        status: "draft",
      })
      .select("id")
      .single();
    const transferId = (data as { id?: string } | null)?.id;
    if (error || !transferId) {
      toast.error(error?.message || t("saveFailed"));
      return;
    }
    const { error: lineError } = await db.from("stock_transfer_line").insert({
      transfer_id: transferId,
      company_id: companyId,
      variant_id: variantId,
      quantity: Number(qty) || 1,
    });
    if (lineError) {
      toast.error(lineError.message);
      return;
    }
    const { error: sendError } = await callUntypedRpc(supabase, "send_stock_transfer", {
      p_transfer_id: transferId,
    });
    if (sendError) {
      toast.error(sendError.message);
      return;
    }
    toast.success(t("transferSent"));
  };

  const startCount = async () => {
    if (!companyId || !locationId) return;
    const catalog = await fetchCountCatalog(companyId, locationId);
    setCountLines(catalog.map((item) => ({ ...item, counted: null })));
    setUnknownCodes([]);
    setReviewing(false);
    setCountUnscannedAsZero(false);
    setCounting(true);
    setApplyKey(`count:${locationId}:${Date.now()}`);
    toast.success(t("countStarted"));
  };

  const scanCount = async (rawCode?: string) => {
    const code = (rawCode ?? countCode).trim();
    if (!counting || !companyId || !code) return;
    const variant = await findVariantByCode(companyId, code);
    if (!variant) {
      setUnknownCodes((current) => (current.includes(code) ? current : [...current, code]));
      setCountCode("");
      toast.error(t("unknownCode"));
      return;
    }
    setCountLines((current) => {
      const existing = current.find((line) => line.variantId === variant.id);
      if (existing) {
        return current.map((line) =>
          line.variantId === variant.id
            ? { ...line, counted: (line.counted ?? 0) + 1 }
            : line,
        );
      }
      return [
        ...current,
        {
          variantId: variant.id,
          productId: variant.product_id,
          name: variant.sku || variant.id.slice(0, 8),
          sku: variant.sku,
          onHand: 0,
          counted: 1,
        },
      ];
    });
    setCountCode("");
    toast.success(t("counted"));
  };

  useBarcodeWedge((code) => {
    void scanCount(code);
  }, counting && !reviewing);

  const refreshLevels = async () => {
    if (!companyId || !locationId) return;
    const catalog = await fetchCountCatalog(companyId, locationId);
    const onHand = new Map(catalog.map((item) => [item.variantId, item.onHand]));
    setCountLines((current) =>
      current.map((line) => ({
        ...line,
        onHand: onHand.get(line.variantId) ?? line.onHand,
        name: catalog.find((item) => item.variantId === line.variantId)?.name || line.name,
      })),
    );
  };

  const openReview = async () => {
    await refreshLevels();
    setReviewing(true);
  };

  const applyCount = async () => {
    if (!locationId || !counting) return;
    try {
      await applyStockCount({
        locationId,
        mode: "actual",
        lines: countLines
          .filter((line) => line.counted != null)
          .map((line) => ({
            variant_id: line.variantId,
            counted: Number(line.counted) || 0,
          })),
        countUnscannedAsZero,
        idempotencyKey: applyKey,
      });
      setCounting(false);
      setReviewing(false);
      setCountLines([]);
      setUnknownCodes([]);
      toast.success(t("countApplied"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("saveFailed"));
    }
  };

  const recordBackbar = async () => {
    if (!locationId || !variantId) return;
    const supabase = createClient();
    try {
      await recordBackbarUsage({
        locationId,
        variantId,
        quantity: Number(backbarQty) || 0,
      });
      toast.success(t("backbarSaved"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("saveFailed"));
    }
  };

  const scannedLines = useMemo(
    () => countLines.filter((line) => line.counted != null),
    [countLines],
  );
  const unscannedLines = useMemo(
    () => countLines.filter((line) => line.counted == null),
    [countLines],
  );

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-3 rounded-lg border p-4">
        <h2 className="font-semibold">{t("transferTitle")}</h2>
        <Select value={variantId} onValueChange={setVariantId}>
          <SelectTrigger>
            <SelectValue placeholder={t("product")} />
          </SelectTrigger>
          <SelectContent>
            {products.map((product) => (
              <SelectItem key={product.id} value={product.id}>
                {product.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={toLocationId} onValueChange={setToLocationId}>
          <SelectTrigger>
            <SelectValue placeholder={t("toLocation")} />
          </SelectTrigger>
          <SelectContent>
            {locations
              .filter((location) => location.id !== locationId)
              .map((location) => (
                <SelectItem key={location.id} value={location.id}>
                  {location.name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <Input value={qty} onChange={(e) => setQty(e.target.value)} />
        <Button onClick={() => void createTransfer()}>{t("sendTransfer")}</Button>
      </div>

      <div className="space-y-3 rounded-lg border p-4">
        <h2 className="font-semibold">{t("countTitle")}</h2>
        {!counting ? (
          <Button variant="outline" onClick={() => void startCount()}>
            {t("startCount")}
          </Button>
        ) : reviewing ? (
          <>
            <p className="text-sm text-muted-foreground">{t("unscannedStay")}</p>
            <div className="space-y-2">
              {scannedLines.map((line) => {
                const counted = Number(line.counted) || 0;
                const delta = counted - line.onHand;
                return (
                  <div key={line.variantId} className="rounded-md border px-3 py-2 text-sm">
                    <div className="font-medium">{line.name}</div>
                    <div className="text-muted-foreground">
                      {t("scannedQty")} {counted} · {t("currentStock")} {line.onHand} · {t("delta")}{" "}
                      {formatDelta(delta)}
                    </div>
                  </div>
                );
              })}
            </div>
            {unscannedLines.length > 0 ? (
              <div className="space-y-2">
                <div className="text-sm font-medium">{t("unscanned")}</div>
                {unscannedLines.map((line) => (
                  <div key={line.variantId} className="flex justify-between text-sm">
                    <span>{line.name}</span>
                    <span className="text-muted-foreground">
                      {countUnscannedAsZero ? "0" : t("unchanged")}
                    </span>
                  </div>
                ))}
                <Button
                  variant={countUnscannedAsZero ? "default" : "outline"}
                  onClick={() => setCountUnscannedAsZero((value) => !value)}
                >
                  {t("countUnscannedAsZero")}
                </Button>
              </div>
            ) : null}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setReviewing(false)}>
                {t("backToCount")}
              </Button>
              <Button onClick={() => void applyCount()}>{t("applyCount")}</Button>
            </div>
          </>
        ) : (
          <>
            <Input
              value={countCode}
              onChange={(e) => setCountCode(e.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void scanCount();
                }
              }}
              placeholder={t("scanCode")}
            />
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => void scanCount()}>
                {t("scan")}
              </Button>
              <Button onClick={() => void openReview()} disabled={scannedLines.length === 0}>
                {t("reviewCount")}
              </Button>
            </div>
            {scannedLines.map((line) => (
              <div key={line.variantId} className="flex items-center gap-2">
                <div className="min-w-0 flex-1 text-sm">{line.name}</div>
                <Input
                  className="w-20"
                  value={String(line.counted ?? 0)}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    setCountLines((current) =>
                      current.map((item) =>
                        item.variantId === line.variantId
                          ? { ...item, counted: Number.isFinite(next) ? next : 0 }
                          : item,
                      ),
                    );
                  }}
                />
              </div>
            ))}
            {unknownCodes.length > 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("unknownCode")}: {unknownCodes.join(", ")}
              </p>
            ) : null}
          </>
        )}
      </div>

      <div className="space-y-3 rounded-lg border p-4">
        <h2 className="font-semibold">{t("backbarTitle")}</h2>
        <Label>{t("quantity")}</Label>
        <Input value={backbarQty} onChange={(e) => setBackbarQty(e.target.value)} />
        <Button onClick={() => void recordBackbar()}>{t("recordBackbar")}</Button>
      </div>
    </div>
  );
}
