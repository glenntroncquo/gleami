import { supabase } from '@/lib/supabase';

/** Live inventory tables/RPCs exist; generated types in this repo predate them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const live = supabase as any;

export type StocktakeMode = 'actual' | 'new';

export type StocktakeLine = {
  id: string;
  variant_id: string | null;
  code_raw: string | null;
  counted: number | null;
  snapshot_on_hand: number | null;
  unit_cost: number | null;
  unrecognized: boolean;
  skipped: boolean;
  count_as_zero: boolean;
  product_id: string | null;
  product_name: string | null;
};

export type CountApplyLine = {
  variant_id: string;
  counted: number;
  unit_cost?: number | null;
};

function asNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function loadCountCatalog(input: {
  companyId: string;
  locationId: string;
  productId?: string | null;
}): Promise<StocktakeLine[]> {
  let query = live
    .from('product_variant')
    .select('id, product_id, cost_price, product:product_id ( name )')
    .eq('company_id', input.companyId)
    .eq('track_inventory', true);
  if (input.productId) query = query.eq('product_id', input.productId);

  const variants = await query;
  if (variants.error) throw variants.error;
  const rows = (variants.data as Array<{
    id: string;
    product_id: string;
    cost_price: number | null;
    product?: { name?: string | null } | null;
  }> | null) ?? [];
  if (rows.length === 0) return [];

  const levels = await live
    .from('inventory_level')
    .select('variant_id, on_hand, avg_cost')
    .eq('location_id', input.locationId)
    .in('variant_id', rows.map((row) => row.id));
  if (levels.error) throw levels.error;

  const levelByVariant = new Map(
    ((levels.data as Array<{ variant_id: string; on_hand: number | null; avg_cost: number | null }> | null) ?? []).map(
      (row) => [row.variant_id, row]
    )
  );

  return rows.map((row) => {
    const level = levelByVariant.get(row.id);
    return {
      id: row.id,
      variant_id: row.id,
      code_raw: null,
      counted: null,
      snapshot_on_hand: asNumber(level?.on_hand) ?? 0,
      unit_cost: asNumber(level?.avg_cost) ?? asNumber(row.cost_price),
      unrecognized: false,
      skipped: false,
      count_as_zero: false,
      product_id: row.product_id,
      product_name: row.product?.name ?? null,
    };
  });
}

export async function refreshCountLevels(
  locationId: string,
  lines: StocktakeLine[]
): Promise<StocktakeLine[]> {
  const variantIds = lines.map((line) => line.variant_id).filter(Boolean) as string[];
  if (variantIds.length === 0) return lines;

  const levels = await live
    .from('inventory_level')
    .select('variant_id, on_hand')
    .eq('location_id', locationId)
    .in('variant_id', variantIds);
  if (levels.error) throw levels.error;

  const onHand = new Map(
    ((levels.data as Array<{ variant_id: string; on_hand: number | null }> | null) ?? []).map((row) => [
      row.variant_id,
      asNumber(row.on_hand) ?? 0,
    ])
  );

  return lines.map((line) =>
    line.variant_id ? { ...line, snapshot_on_hand: onHand.get(line.variant_id) ?? 0 } : line
  );
}

export async function findCountVariant(
  companyId: string,
  code: string
): Promise<{ id: string; product_id: string } | null> {
  const { data, error } = await live.rpc('find_variant_by_code', {
    p_company_id: companyId,
    p_code: code,
  });
  if (error) throw error;
  const variant = data as { id?: string; product_id?: string } | null;
  if (!variant?.id || !variant.product_id) return null;
  return { id: variant.id, product_id: variant.product_id };
}

export async function applyStockCount(input: {
  locationId: string;
  mode: StocktakeMode;
  lines: CountApplyLine[];
  countUnscannedAsZero?: boolean;
  productId?: string | null;
  idempotencyKey?: string | null;
}): Promise<number> {
  const { data, error } = await live.rpc('apply_stock_count', {
    p_location_id: input.locationId,
    p_mode: input.mode,
    p_lines: input.lines,
    p_count_unscanned_as_zero: Boolean(input.countUnscannedAsZero),
    p_product_id: input.productId ?? null,
    p_idempotency_key: input.idempotencyKey ?? null,
  });
  if (error) throw error;
  return Number(data ?? 0);
}
