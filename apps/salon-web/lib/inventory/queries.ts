import { createClient } from "@/lib/supabase/client";
import { callUntypedRpc } from "@/lib/supabase/untyped-rpc";
import {
  availableFromLevel,
  inventoryClient,
  parseOversellPolicy,
  type OversellPolicy,
} from "./client";

export type DefaultVariant = {
  id: string;
  product_id: string;
  sku: string | null;
};

export type InventoryLevelRow = {
  variant_id: string;
  location_id: string;
  on_hand: number | null;
  committed: number | null;
};

export type LocationStock = {
  variantId: string;
  onHand: number;
  committed: number;
  available: number;
};

export async function fetchOversellPolicy(
  companyId: string,
): Promise<OversellPolicy> {
  const db = inventoryClient();
  const { data } = await db
    .from("company")
    .select("oversell_policy")
    .eq("id", companyId)
    .maybeSingle();
  const row = data as { oversell_policy?: string | null } | null;
  return parseOversellPolicy(row?.oversell_policy);
}

export async function fetchDefaultVariants(
  companyId: string,
  productIds?: string[],
): Promise<DefaultVariant[]> {
  const db = inventoryClient();
  let query = db
    .from("product_variant")
    .select("id, product_id, sku")
    .eq("company_id", companyId)
    .eq("is_default", true);
  if (productIds && productIds.length > 0) {
    query = query.in("product_id", productIds);
  }
  const { data, error } = await query;
  if (error) {
    console.error("Error loading default variants:", error);
    return [];
  }
  return (data || []) as DefaultVariant[];
}

export async function fetchDefaultVariantId(
  productId: string,
): Promise<string | null> {
  const db = inventoryClient();
  const { data } = await db
    .from("product_variant")
    .select("id")
    .eq("product_id", productId)
    .eq("is_default", true)
    .maybeSingle();
  return (data as { id?: string } | null)?.id ?? null;
}

export async function fetchLocationLevels(
  companyId: string,
  locationId: string,
): Promise<InventoryLevelRow[]> {
  const db = inventoryClient();
  const { data, error } = await db
    .from("inventory_level")
    .select("variant_id, location_id, on_hand, committed")
    .eq("company_id", companyId)
    .eq("location_id", locationId);
  if (error) {
    console.error("Error loading inventory levels:", error);
    return [];
  }
  return (data || []) as InventoryLevelRow[];
}

export async function fetchProductLocationStock(
  productId: string,
  locationId: string,
): Promise<LocationStock | null> {
  const variantId = await fetchDefaultVariantId(productId);
  if (!variantId) return null;
  const db = inventoryClient();
  const { data } = await db
    .from("inventory_level")
    .select("variant_id, location_id, on_hand, committed")
    .eq("variant_id", variantId)
    .eq("location_id", locationId)
    .maybeSingle();
  const row = data as InventoryLevelRow | null;
  const onHand = Number(row?.on_hand || 0);
  const committed = Number(row?.committed || 0);
  return {
    variantId,
    onHand,
    committed,
    available: availableFromLevel(onHand, committed),
  };
}

export async function attachLocationStock<
  T extends { id: string; stock_qty?: number | null },
>(
  products: T[],
  companyId: string,
  locationId: string | null | undefined,
): Promise<
  Array<
    T & {
      variant_id: string | null;
      available: number;
    }
  >
> {
  if (!locationId || products.length === 0) {
    return products.map((product) => ({
      ...product,
      variant_id: null,
      available: Number(product.stock_qty || 0),
    }));
  }

  const [variants, levels] = await Promise.all([
    fetchDefaultVariants(
      companyId,
      products.map((product) => product.id),
    ),
    fetchLocationLevels(companyId, locationId),
  ]);

  const variantByProduct = new Map(
    variants.map((variant) => [variant.product_id, variant.id]),
  );
  const levelByVariant = new Map(
    levels.map((level) => [level.variant_id, level]),
  );

  return products.map((product) => {
    const variantId = variantByProduct.get(product.id) ?? null;
    const level = variantId ? levelByVariant.get(variantId) : undefined;
    const available = level
      ? availableFromLevel(level.on_hand, level.committed)
      : 0;
    return { ...product, variant_id: variantId, available };
  });
}

export type FoundVariant = {
  id: string;
  product_id: string;
  sku: string | null;
};

export type CountCatalogItem = {
  variantId: string;
  productId: string;
  name: string;
  sku: string | null;
  onHand: number;
};

export type CountApplyLine = {
  variant_id: string;
  counted: number;
  unit_cost?: number | null;
};

export async function fetchCountCatalog(
  companyId: string,
  locationId: string,
): Promise<CountCatalogItem[]> {
  const db = inventoryClient();
  const { data: variants, error } = await db
    .from("product_variant")
    .select("id, product_id, sku")
    .eq("company_id", companyId)
    .eq("track_inventory", true);
  if (error) {
    console.error("Error loading count catalog:", error);
    return [];
  }

  const rows =
    (variants as Array<{
      id: string;
      product_id: string;
      sku: string | null;
    }> | null) ?? [];
  if (rows.length === 0) return [];

  const [{ data: products }, levels] = await Promise.all([
    db.from("product").select("id, name").eq("company_id", companyId),
    fetchLocationLevels(companyId, locationId),
  ]);
  const nameByProduct = new Map(
    ((products || []) as Array<{ id: string; name: string | null }>).map((row) => [
      row.id,
      row.name,
    ]),
  );
  const onHand = new Map(
    levels.map((level) => [level.variant_id, Number(level.on_hand || 0)]),
  );

  return rows.map((row) => ({
    variantId: row.id,
    productId: row.product_id,
    name: nameByProduct.get(row.product_id) || row.id.slice(0, 8),
    sku: row.sku,
    onHand: onHand.get(row.id) ?? 0,
  }));
}

export async function applyStockCount(input: {
  locationId: string;
  mode: "actual" | "new";
  lines: CountApplyLine[];
  countUnscannedAsZero?: boolean;
  productId?: string | null;
  idempotencyKey?: string | null;
}): Promise<number> {
  const supabase = createClient();
  const { data, error } = await callUntypedRpc(supabase, "apply_stock_count", {
    p_location_id: input.locationId,
    p_mode: input.mode,
    p_lines: input.lines,
    p_count_unscanned_as_zero: Boolean(input.countUnscannedAsZero),
    p_product_id: input.productId ?? null,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

export type PurchaseReceiptLine = {
  variant_id: string;
  quantity: number;
  unit_cost?: number | null;
};

export async function recordBackbarUsage(input: {
  locationId: string;
  variantId: string;
  quantity: number;
  note?: string | null;
}): Promise<void> {
  const supabase = createClient();
  const { error } = await callUntypedRpc(supabase, "record_backbar_usage", {
    p_location_id: input.locationId,
    p_variant_id: input.variantId,
    p_quantity: input.quantity,
    p_note: input.note ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function recordPurchaseReceipt(input: {
  locationId: string;
  supplierId: string;
  lines: PurchaseReceiptLine[];
  notes?: string | null;
}): Promise<string> {
  const supabase = createClient();
  const { data, error } = await callUntypedRpc(supabase, "record_purchase_receipt", {
    p_location_id: input.locationId,
    p_supplier_id: input.supplierId,
    p_lines: input.lines,
    p_notes: input.notes ?? null,
  });
  if (error) throw new Error(error.message);
  const row = data as { id?: string } | null;
  if (!row?.id) throw new Error("Purchase receipt was not saved");
  return row.id;
}

export async function findVariantByCode(
  companyId: string,
  code: string,
): Promise<FoundVariant | null> {
  const supabase = createClient();
  const { data, error } = await callUntypedRpc(supabase, "find_variant_by_code", {
    p_company_id: companyId,
    p_code: code,
  });
  if (error) {
    console.error("find_variant_by_code failed:", error);
    return null;
  }
  const row = data as FoundVariant | FoundVariant[] | null;
  if (!row) return null;
  if (Array.isArray(row)) return row[0] ?? null;
  if (!row.id || !row.product_id) return null;
  return row;
}
