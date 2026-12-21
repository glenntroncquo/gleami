import { createClient } from "@/lib/supabase/client";
import { asLocationClient, type LocationSupabase } from "@/lib/location";

/** Untyped PostgREST/RPC surface for inventory tables that generated types omit. */
export function inventoryClient(
  supabase: ReturnType<typeof createClient> | LocationSupabase = createClient(),
): LocationSupabase {
  return asLocationClient(supabase);
}

export function availableFromLevel(
  onHand: number | null | undefined,
  committed: number | null | undefined,
): number {
  return Number(onHand || 0) - Number(committed || 0);
}

export type OversellPolicy = "allow" | "warn" | "block";

export function parseOversellPolicy(value: unknown): OversellPolicy {
  if (value === "allow" || value === "block" || value === "warn") return value;
  return "warn";
}

export type StockDecision = {
  allowed: boolean;
  warn: boolean;
};

/** Cart qty vs location available. `block` refuses; `warn` allows with a warning. */
export function decideStockAdd(
  nextQty: number,
  available: number,
  policy: OversellPolicy,
): StockDecision {
  if (nextQty <= available) return { allowed: true, warn: false };
  if (policy === "block") return { allowed: false, warn: true };
  if (policy === "allow") return { allowed: true, warn: false };
  return { allowed: true, warn: true };
}

export function productAvailable(product: {
  available?: number | null;
  stock_qty?: number | null;
}): number {
  if (typeof product.available === "number") return product.available;
  return Number(product.stock_qty || 0);
}
