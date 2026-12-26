import { supabase } from '@/lib/supabase';

/** Live inventory tables/RPCs exist; generated types in this repo predate them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const live = supabase as any;

export type StocktakeMode = 'actual' | 'new';

/** A product whose stock is tracked, with what is on hand at one location. */
export type CountItem = {
  variantId: string;
  productId: string;
  name: string | null;
  onHand: number;
  isDefault: boolean;
};

export type CountApplyLine = {
  variant_id: string;
  counted: number;
  unit_cost?: number | null;
};

const CATALOG_PAGE = 1000;

/** Everything that can be counted here, or just `variantId`. Untracked products are left out. */
export async function loadCountCatalog(input: {
  companyId: string;
  locationId: string;
  variantId?: string;
}): Promise<CountItem[]> {
  const items: CountItem[] = [];
  for (let from = 0; ; from += CATALOG_PAGE) {
    let query = live
      .from('product_variant')
      .select('id, product_id, is_default, product:product_id ( name ), inventory_level ( on_hand )')
      .eq('company_id', input.companyId)
      .eq('track_inventory', true)
      .eq('is_deleted', false)
      .eq('inventory_level.location_id', input.locationId);
    if (input.variantId) query = query.eq('id', input.variantId);
    const { data, error } = await query.order('id').range(from, from + CATALOG_PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as {
      id: string;
      product_id: string;
      is_default: boolean;
      product: { name: string | null } | null;
      inventory_level: { on_hand: number | null }[];
    }[];
    for (const row of rows) {
      items.push({
        variantId: row.id,
        productId: row.product_id,
        name: row.product?.name ?? null,
        onHand: Number(row.inventory_level[0]?.on_hand ?? 0),
        isDefault: row.is_default,
      });
    }
    if (rows.length < CATALOG_PAGE) return items;
  }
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
