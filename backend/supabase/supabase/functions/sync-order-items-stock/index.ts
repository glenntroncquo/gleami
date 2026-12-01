import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { assertInternalSecret } from "@/shared/internal-secret";
import { UnauthenticatedError } from "@/shared/errors";
import { createSupabaseClient } from "@/shared/supabase";
import {
  syncOrderItemsStockFromWebhook,
  type OrderItemWebhookPayload,
} from "../_shared/order/sync-stock.ts";

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return json({ success: false, error: "Method not allowed" }, 405);
  }

  try {
    assertInternalSecret(req);
    const payload = await req.json() as OrderItemWebhookPayload;
    const data = await syncOrderItemsStockFromWebhook(createSupabaseClient(), payload);
    return json({ success: true, data }, 200);
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      return json({ success: false, error: "Unauthorized" }, 401);
    }
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    console.error("Error syncing order item stock:", error);
    return json({ success: false, error: message }, 500);
  }
});
