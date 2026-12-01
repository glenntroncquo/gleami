import { createSupabaseClient } from "@/shared/supabase";
import { syncOrderPaymentStateInFunction } from "./sync-payment-state.ts";

type OrderItemRow = {
  id: string;
  order_id: string;
  company_id: string;
  product_id?: string | null;
  quantity?: number | null;
};

export type OrderItemWebhookPayload =
  | {
    type: "INSERT";
    table: string;
    schema: string;
    record: OrderItemRow;
    old_record?: null;
  }
  | {
    type: "UPDATE";
    table: string;
    schema: string;
    record: OrderItemRow;
    old_record: OrderItemRow;
  }
  | {
    type: "DELETE";
    table: string;
    schema: string;
    record?: null;
    old_record: OrderItemRow;
  };

type SupabaseClient = ReturnType<typeof createSupabaseClient>;

type OrderTotals = {
  subtotal: number;
  tax_amount: number;
  discount_amount: number;
  total_amount: number;
};

type SyncResult = {
  order_id: string;
  updated_items: string[];
  removed_items: string[];
  order_totals: OrderTotals | null;
  payment_summary: {
    order_id: string;
    company_id: string;
    payment_status: string;
    amount_paid: number;
    total_amount: number;
    remaining_due: number;
  } | null;
};

function clampDiscount(discountAmount: number, quantity: number, unitPrice: number) {
  const lineGross = quantity * unitPrice;
  return Math.min(Math.max(discountAmount || 0, 0), lineGross);
}

async function recalcOrderTotals(
  supabase: SupabaseClient,
  companyId: string,
  orderId: string,
): Promise<OrderTotals> {
  const { data: items, error: itemsError } = await supabase
    .from("order_item")
    .select("quantity, unit_price, vat_rate, discount_amount")
    .eq("order_id", orderId)
    .eq("company_id", companyId);

  if (itemsError) {
    throw new Error(`Failed to load order items for totals: ${itemsError.message}`);
  }

  let totalAmount = 0;
  let taxAmount = 0;
  let discountAmount = 0;

  for (const item of items || []) {
    const quantity = Number(item.quantity ?? 0);
    const unitPrice = Number(item.unit_price ?? 0);
    const vatRate = Number(item.vat_rate ?? 0);
    const discount = clampDiscount(Number(item.discount_amount ?? 0), quantity, unitPrice);
    const grossAfterDiscount = Math.max(0, quantity * unitPrice - discount);

    totalAmount += grossAfterDiscount;
    discountAmount += discount;
    taxAmount += vatRate > 0 ? grossAfterDiscount * (vatRate / (100 + vatRate)) : 0;
  }

  const subtotal = totalAmount - taxAmount;

  const totals = {
    subtotal: Math.round(subtotal * 100) / 100,
    tax_amount: Math.round(taxAmount * 100) / 100,
    discount_amount: Math.round(discountAmount * 100) / 100,
    total_amount: Math.round(totalAmount * 100) / 100,
  };

  const { error: updateError } = await supabase
    .from("order")
    .update({
      subtotal: totals.subtotal,
      tax_amount: totals.tax_amount,
      discount_amount: totals.discount_amount,
      total_amount: totals.total_amount,
      updated_at: new Date().toISOString(),
    })
    .eq("id", orderId)
    .eq("company_id", companyId);

  if (updateError) {
    throw new Error(`Failed to update order totals: ${updateError.message}`);
  }

  return totals;
}

export type WebhookSyncResult =
  | { skipped: true; reason: string }
  | ({ skipped: false } & SyncResult);

/**
 * Recalculates order totals and payment state after an order item change.
 * Product stock is adjusted by a database trigger on order_item, not here,
 * so a failed or repeated webhook call cannot skew stock.
 * DELETE uses old_record only, because the row is already gone.
 */
export async function syncOrderItemsStockFromWebhook(
  supabase: SupabaseClient,
  payload: OrderItemWebhookPayload,
  options?: { recalculate_order_totals?: boolean },
): Promise<WebhookSyncResult> {
  const recalculate_order_totals = options?.recalculate_order_totals ?? true;

  if (payload.table !== "order_item" || payload.schema !== "public") {
    return { skipped: true, reason: "ignored_non_order_item_webhook" };
  }

  const row = payload.type === "DELETE" ? payload.old_record : payload.record;
  const orderId = row.order_id;
  const companyId = row.company_id;
  const updatedItems = payload.type === "DELETE" ? [] : [row.id];
  const removedItems = payload.type === "DELETE" ? [row.id] : [];

  const { data: order, error: orderError } = await supabase
    .from("order")
    .select("id, company_id")
    .eq("id", orderId)
    .eq("company_id", companyId)
    .maybeSingle();

  if (orderError) {
    throw new Error(`Failed to load order ${orderId}: ${orderError.message}`);
  }
  if (!order) {
    // Deleting an order removes its items first; there is nothing left to total.
    return { skipped: true, reason: "order_not_found" };
  }

  const orderTotals = recalculate_order_totals
    ? await recalcOrderTotals(supabase, companyId, orderId)
    : null;

  const paymentSummary = await syncOrderPaymentStateInFunction(supabase, {
    order_id: orderId,
    company_id: companyId,
  });

  return {
    skipped: false,
    order_id: orderId,
    updated_items: updatedItems,
    removed_items: removedItems,
    order_totals: orderTotals,
    payment_summary: paymentSummary,
  };
}
