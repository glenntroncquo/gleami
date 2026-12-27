import { findLineByName } from '@/lib/product-lines';
import { supabase } from '@/lib/supabase';

/** Live inventory tables/RPCs exist; generated types in this repo predate them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const live = supabase as any;

export type ProductTaxonomyRow = {
  id: string;
  name: string | null;
};

export type ManagedProduct = {
  id: string;
  name: string | null;
  sku: string | null;
  barcode: string | null;
  description: string | null;
  cost_price: number | null;
  price_net: number | null;
  price_gross: number | null;
  vat_rate: number | null;
  stock_qty: number | null;
  active: boolean | null;
  product_category_id: string | null;
  product_line_id: string | null;
  product_category: ProductTaxonomyRow | null;
  product_line: ProductTaxonomyRow | null;
  kind?: string | null;
};

export type ProductKind = 'retail' | 'professional' | 'both';
export type ProductUnit = 'piece' | 'ml' | 'g';

export type ProductFields = {
  name: string;
  sku: string | null;
  barcode: string | null;
  description: string | null;
  costPrice: number | null;
  priceGross: number | null;
  priceNet: number | null;
  vatRate: number;
  stockQty: number;
  active: boolean;
  productCategoryId: string | null;
  productLineId: string | null;
  kind: ProductKind;
  unitOfMeasure: ProductUnit;
  contentSize: number | null;
  trackInventory: boolean;
};

export type ProductVariant = {
  id: string;
  company_id: string;
  product_id: string;
  name: string | null;
  sku: string | null;
  cost_price: number | null;
  is_default: boolean;
  track_inventory: boolean;
  active: boolean;
  unit_of_measure: string | null;
  content_size: number | null;
};

export type LocationStock = {
  on_hand: number;
  committed: number;
  available: number;
};

export type InventoryMovement = {
  id: string;
  quantity_delta: number;
  reason: string;
  note: string | null;
  occurred_at: string;
  unit_cost: number | null;
};

export type AdjustStockReason =
  | 'damage'
  | 'expiry'
  | 'theft'
  | 'internal_use'
  | 'stock_found'
  | 'manual_correction';

const MANAGED_PRODUCT_SELECT = `
  id, name, sku, barcode, description, cost_price, price_net, price_gross, vat_rate,
  stock_qty, active, product_category_id, product_line_id, kind,
  product_category:product_category_id ( id, name ),
  product_line:product_line_id ( id, name )
`;

function asNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export async function fetchProducts(companyId: string): Promise<ManagedProduct[]> {
  const { data, error } = await supabase
    .from('product')
    .select(MANAGED_PRODUCT_SELECT)
    .eq('company_id', companyId)
    .eq('is_deleted', false)
    .order('name', { ascending: true });

  if (error) throw error;
  return (data as unknown as ManagedProduct[] | null) ?? [];
}

export async function fetchProduct(productId: string): Promise<ManagedProduct | null> {
  const { data, error } = await supabase
    .from('product')
    .select(MANAGED_PRODUCT_SELECT)
    .eq('id', productId)
    .maybeSingle();

  if (error) throw error;
  return data as unknown as ManagedProduct | null;
}

export async function findProductByBarcode(companyId: string, barcode: string): Promise<ManagedProduct | null> {
  const trimmed = barcode.trim();
  if (!trimmed) return null;

  const { data, error } = await live.rpc('find_variant_by_code', {
    p_company_id: companyId,
    p_code: trimmed,
  });

  if (error) throw error;
  const variant = data as ProductVariant | null;
  if (!variant?.id || !variant.product_id) return null;
  return fetchProduct(variant.product_id);
}

export async function fetchDefaultVariant(productId: string): Promise<ProductVariant | null> {
  const { data, error } = await live
    .from('product_variant')
    .select('id, company_id, product_id, name, sku, cost_price, is_default, track_inventory, active, unit_of_measure, content_size')
    .eq('product_id', productId)
    .eq('is_default', true)
    .maybeSingle();

  if (error) throw error;
  return (data as ProductVariant | null) ?? null;
}

export async function fetchLocationStock(variantId: string, locationId: string): Promise<LocationStock> {
  const { data, error } = await live
    .from('inventory_level')
    .select('on_hand, committed')
    .eq('variant_id', variantId)
    .eq('location_id', locationId)
    .maybeSingle();

  if (error) throw error;
  const onHand = asNumber(data?.on_hand);
  const committed = asNumber(data?.committed);
  return {
    on_hand: onHand,
    committed,
    available: onHand - committed,
  };
}

export async function fetchMovements(variantId: string, locationId: string, limit = 12): Promise<InventoryMovement[]> {
  const { data, error } = await live
    .from('inventory_movement')
    .select('id, quantity_delta, reason, note, occurred_at, unit_cost')
    .eq('variant_id', variantId)
    .eq('location_id', locationId)
    .order('occurred_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return ((data as InventoryMovement[] | null) ?? []).map((row) => ({
    ...row,
    quantity_delta: asNumber(row.quantity_delta),
    unit_cost: row.unit_cost == null ? null : asNumber(row.unit_cost),
  }));
}

export async function adjustStock(input: {
  variantId: string;
  locationId: string;
  quantityDelta: number;
  reason: AdjustStockReason;
  note?: string | null;
  unitCost?: number | null;
  idempotencyKey?: string | null;
}): Promise<LocationStock> {
  const { data, error } = await live.rpc('adjust_inventory', {
    p_variant_id: input.variantId,
    p_location_id: input.locationId,
    p_quantity_delta: input.quantityDelta,
    p_reason: input.reason,
    p_note: input.note ?? null,
    p_unit_cost: input.unitCost ?? null,
    p_idempotency_key: input.idempotencyKey ?? `adjust:${input.variantId}:${Date.now()}:${Math.random().toString(36).slice(2)}`,
  });

  if (error) throw error;
  const onHand = asNumber(data?.on_hand);
  const committed = asNumber(data?.committed);
  return {
    on_hand: onHand,
    committed,
    available: onHand - committed,
  };
}

/** The bottle opened during a visit, if any. Undoing removes the usage, so what is left counts. */
export async function fetchOpenedBottle(appointmentId: string, variantId: string): Promise<string | null> {
  const { data, error } = await live
    .from('backbar_usage')
    .select('id')
    .eq('appointment_id', appointmentId)
    .eq('variant_id', variantId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

/** Takes one bottle out of stock and returns the usage, which undoBottleOpened puts back. */
export async function recordBottleOpened(input: {
  variantId: string;
  locationId: string;
  appointmentId?: string | null;
}): Promise<string> {
  const { data, error } = await live.rpc('record_backbar_usage', {
    p_location_id: input.locationId,
    p_variant_id: input.variantId,
    p_quantity: 1,
    p_appointment_id: input.appointmentId ?? null,
  });
  if (error) throw error;
  return data.id;
}

export async function undoBottleOpened(usageId: string): Promise<void> {
  const { error } = await live.rpc('undo_backbar_usage', { p_usage_id: usageId });
  if (error) throw error;
}

export async function recordOpeningBalance(input: {
  variantId: string;
  locationId: string;
  quantity: number;
  unitCost?: number | null;
}): Promise<void> {
  const { error } = await live.rpc('record_opening_balance', {
    p_variant_id: input.variantId,
    p_location_id: input.locationId,
    p_quantity: input.quantity,
    p_unit_cost: input.unitCost ?? null,
  });
  if (error) throw error;
}

export async function fetchLocationStockByProduct(
  companyId: string,
  locationId: string
): Promise<Record<string, number>> {
  const variants = await live
    .from('product_variant')
    .select('id, product_id')
    .eq('company_id', companyId)
    .eq('is_default', true);
  if (variants.error) throw variants.error;
  const rows = (variants.data as { id: string; product_id: string }[] | null) ?? [];
  if (rows.length === 0) return {};

  const levels = await live
    .from('inventory_level')
    .select('variant_id, on_hand')
    .eq('location_id', locationId)
    .in('variant_id', rows.map((row) => row.id));
  if (levels.error) throw levels.error;

  const onHand = new Map(
    ((levels.data as { variant_id: string; on_hand: number }[] | null) ?? []).map((row) => [
      row.variant_id,
      asNumber(row.on_hand),
    ])
  );
  const byProduct: Record<string, number> = {};
  for (const row of rows) {
    byProduct[row.product_id] = onHand.get(row.id) ?? 0;
  }
  return byProduct;
}

export async function attachBarcodeToProduct(productId: string, code: string): Promise<void> {
  const trimmed = code.trim();
  if (!trimmed) return;
  const variant = await fetchDefaultVariant(productId);
  if (!variant) throw new Error('Default variant not found');

  const { error } = await live.from('product_barcode').insert({
    company_id: variant.company_id,
    variant_id: variant.id,
    code_raw: trimmed,
    kind: 'gtin',
    is_primary: false,
  });
  if (error) throw error;

  const product = await fetchProduct(productId);
  if (product && !product.barcode) {
    const { error: updateError } = await supabase.from('product').update({ barcode: trimmed }).eq('id', productId);
    if (updateError) throw updateError;
  }
}

export async function fetchOversellPolicy(companyId: string): Promise<'allow' | 'warn' | 'block' | null> {
  const { data, error } = await live.from('company').select('oversell_policy').eq('id', companyId).maybeSingle();
  if (error) throw error;
  const policy = data?.oversell_policy;
  if (policy === 'allow' || policy === 'warn' || policy === 'block') return policy;
  return null;
}

export async function createProduct(
  companyId: string,
  fields: ProductFields,
  locationId?: string | null
): Promise<ManagedProduct> {
  const openingQty = locationId ? 0 : fields.stockQty;
  const { data, error } = await live
    .from('product')
    .insert({
      company_id: companyId,
      name: fields.name,
      sku: fields.sku,
      barcode: fields.barcode,
      description: fields.description,
      cost_price: fields.costPrice,
      price_gross: fields.priceGross,
      price_net: fields.priceNet,
      vat_rate: fields.vatRate,
      stock_qty: openingQty,
      active: fields.active,
      product_category_id: fields.productCategoryId,
      product_line_id: fields.productLineId,
      kind: fields.kind,
      created_at: new Date().toISOString(),
    })
    .select(MANAGED_PRODUCT_SELECT)
    .single();

  if (error) throw error;
  const product = data as unknown as ManagedProduct;
  await updateDefaultVariantCatalog(product.id, {
    unitOfMeasure: fields.unitOfMeasure,
    contentSize: fields.contentSize,
    trackInventory: fields.trackInventory,
  });
  if (locationId && fields.stockQty !== 0) {
    const variant = await fetchDefaultVariant(product.id);
    if (!variant) throw new Error('Default variant not found');
    await recordOpeningBalance({
      variantId: variant.id,
      locationId,
      quantity: fields.stockQty,
      unitCost: fields.costPrice,
    });
  }
  return product;
}

export async function updateProduct(productId: string, fields: Omit<ProductFields, 'stockQty'>): Promise<void> {
  const { error } = await live
    .from('product')
    .update({
      name: fields.name,
      sku: fields.sku,
      barcode: fields.barcode,
      description: fields.description,
      cost_price: fields.costPrice,
      price_gross: fields.priceGross,
      price_net: fields.priceNet,
      vat_rate: fields.vatRate,
      active: fields.active,
      product_category_id: fields.productCategoryId,
      product_line_id: fields.productLineId,
      kind: fields.kind,
      updated_at: new Date().toISOString(),
    })
    .eq('id', productId);

  if (error) throw error;
  await updateDefaultVariantCatalog(productId, {
    unitOfMeasure: fields.unitOfMeasure,
    contentSize: fields.contentSize,
    trackInventory: fields.trackInventory,
  });
}

export async function updateDefaultVariantCatalog(
  productId: string,
  fields: { unitOfMeasure: ProductUnit; contentSize: number | null; trackInventory: boolean },
): Promise<void> {
  const variant = await fetchDefaultVariant(productId);
  if (!variant) throw new Error('Default variant not found');
  const { error } = await live
    .from('product_variant')
    .update({
      unit_of_measure: fields.unitOfMeasure,
      content_size: fields.contentSize,
      track_inventory: fields.trackInventory,
      updated_at: new Date().toISOString(),
    })
    .eq('id', variant.id);
  if (error) throw error;
}

export async function fetchLocationReorder(
  variantId: string,
  locationId: string,
): Promise<{ reorderPoint: number | null; reorderQty: number | null }> {
  const { data, error } = await live
    .from('inventory_level')
    .select('reorder_point, reorder_qty')
    .eq('variant_id', variantId)
    .eq('location_id', locationId)
    .maybeSingle();
  if (error) throw error;
  return {
    reorderPoint: data?.reorder_point ?? null,
    reorderQty: data?.reorder_qty ?? null,
  };
}

export async function updateLocationReorder(input: {
  variantId: string;
  locationId: string;
  companyId: string;
  reorderPoint: number | null;
  reorderQty: number | null;
}): Promise<void> {
  const { error } = await live.rpc('set_location_reorder', {
    p_variant_id: input.variantId,
    p_location_id: input.locationId,
    p_reorder_point: input.reorderPoint,
    p_reorder_qty: input.reorderQty,
  });
  if (error) throw error;
}

/** Hides the product. Its sales and stock history stay. */
export async function deleteProduct(productId: string): Promise<void> {
  const { error } = await live.rpc('delete_product', { p_product_id: productId });
  if (error) throw error;
}

export async function fetchProductCategories(): Promise<ProductTaxonomyRow[]> {
  const { data, error } = await supabase
    .from('product_category')
    .select('id, name')
    .eq('is_active', true)
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('name', { ascending: true });

  if (error) throw error;
  return (data as unknown as ProductTaxonomyRow[] | null) ?? [];
}

export async function fetchProductLines(companyId: string): Promise<ProductTaxonomyRow[]> {
  const { data, error } = await supabase
    .from('product_line')
    .select('id, name')
    .eq('company_id', companyId)
    .eq('is_active', true)
    .order('name', { ascending: true });

  if (error) throw error;
  return (data as unknown as ProductTaxonomyRow[] | null) ?? [];
}

/** Products in this line stay, without a line. */
export async function deleteProductLine(lineId: string): Promise<void> {
  // RLS skips a row it does not allow without an error, so ask for the row back.
  const { error } = await supabase.from('product_line').delete().eq('id', lineId).select('id').single();
  if (error) throw error;
}

/** Creates a line, or returns the one that already has this name. */
export async function createProductLine(companyId: string, name: string): Promise<ProductTaxonomyRow> {
  const { data: lines, error: linesError } = await supabase
    .from('product_line')
    .select('id, name, is_active')
    .eq('company_id', companyId);
  if (linesError) throw linesError;
  const existing = findLineByName(lines ?? [], name);
  if (existing) {
    if (!existing.is_active) {
      const { error } = await supabase.from('product_line').update({ is_active: true }).eq('id', existing.id);
      if (error) throw error;
    }
    return { id: existing.id, name: existing.name };
  }

  const { data, error } = await supabase
    .from('product_line')
    .insert({
      company_id: companyId,
      name,
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .select('id, name')
    .single();

  if (error) throw error;
  return data as unknown as ProductTaxonomyRow;
}
