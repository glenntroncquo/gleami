import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { assertInternalSecret } from "@/shared/internal-secret";
import { UnauthenticatedError } from "@/shared/errors";
import { createSupabaseClient } from "@/shared/supabase";
import { syncOrderPaymentStateInFunction } from "../_shared/order/sync-payment-state.ts";

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type PaymentSnapshot = {
  order_id?: string | null;
  company_id?: string | null;
};

function targetOf(row: PaymentSnapshot | null | undefined) {
  if (!row?.order_id || typeof row.order_id !== "string") return null;
  return {
    order_id: row.order_id,
    company_id: row.company_id ?? undefined,
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return json({ success: false, error: "Method not allowed" }, 405);
  }

  try {
    assertInternalSecret(req);
    const body = await req.json();
    const current = targetOf(body?.record as PaymentSnapshot | null | undefined);
    const previous = targetOf(body?.old_record as PaymentSnapshot | null | undefined);
    const targets = [current, previous].filter((target) => target != null);
    const unique = targets.filter(
      (target, index) => targets.findIndex((other) => other.order_id === target.order_id) === index,
    );

    if (unique.length === 0) {
      return json({
        success: true,
        skipped: true,
        message: "Payment is not attached to an order",
      }, 200);
    }

    const supabase = createSupabaseClient();
    const data = [];
    for (const target of unique) {
      data.push(await syncOrderPaymentStateInFunction(supabase, target));
    }

    return json({ success: true, data }, 200);
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      return json({ success: false, error: "Unauthorized" }, 401);
    }
    const message = error instanceof Error ? error.message : "Unknown error occurred";
    console.error("Error syncing order payment state:", error);
    return json({ success: false, error: message }, 500);
  }
});
