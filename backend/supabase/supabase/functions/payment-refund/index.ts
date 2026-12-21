import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import Stripe from "stripe";
import { corsHeaders } from "@/shared/cors";
import { BadResponse, OkResponse } from "@/shared/responses";
import { getAuthContext } from "@/shared/auth-context";
import { requireCompanyPermission } from "@/shared/auth-permission";
import { stripe } from "@/shared/stripe";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return new BadResponse("Method not allowed", 405);

  const auth = await getAuthContext(req);
  const body = await req.json();
  const companyId = String(body.company_id ?? "");
  await requireCompanyPermission(auth, companyId, "payments:refund");

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: payment, error } = await supabase
    .from("payment")
    .select("*")
    .eq("id", body.payment_id)
    .eq("company_id", companyId)
    .single();
  if (error || !payment) return new BadResponse("PAYMENT_NOT_FOUND", 404);

  const amount = Number(body.amount ?? payment.amount ?? 0);
  let providerRefundId: string | null = null;
  if (payment.payment_provider === "stripe" && payment.provider_payment_intent_id) {
    const { data: account } = await supabase
      .from("company_payment_account")
      .select("provider_account_id, account_kind, migrated_from_account_id")
      .eq("company_id", companyId)
      .eq("provider", "stripe")
      .maybeSingle();
    const refund = await stripe.refunds.create(
      {
        payment_intent: payment.provider_payment_intent_id,
        amount: Math.round(amount * 100),
      },
      account?.account_kind === "full"
        ? { stripeAccount: account.provider_account_id, idempotencyKey: body.idempotency_key }
        : { idempotencyKey: body.idempotency_key },
    );
    providerRefundId = refund.id;
  }

  let returnOrderId: string | null = null;
  if (payment.order_id && body.create_return !== false) {
    const { data: returned, error: returnError } = await supabase.rpc("create_return_order", {
      p_order_id: payment.order_id,
      p_restock: body.restock !== false,
      p_note: body.reason ?? null,
    });
    if (returnError) return new BadResponse("RETURN_FAILED", 500, returnError.message);
    returnOrderId = returned?.id ?? null;
  }

  const { data: refundRow, error: refundError } = await supabase.from("refund").insert({
    company_id: companyId,
    payment_id: payment.id,
    order_id: payment.order_id,
    return_order_id: returnOrderId,
    amount,
    reason: body.reason ?? null,
    status: providerRefundId || payment.payment_provider === "cash" ? "succeeded" : "pending",
    provider: payment.payment_provider,
    provider_refund_id: providerRefundId,
    initiated_by: auth.userId ?? null,
  }).select("id").single();
  if (refundError) return new BadResponse("REFUND_FAILED", 500, refundError.message);

  const refunded = amount >= Number(payment.amount ?? payment.amount_gross ?? 0);
  await supabase.from("payment").update({
    status: refunded ? "refunded" : "partially_refunded",
    payment_status: refunded ? "refunded" : payment.payment_status,
    provider_refund_id: providerRefundId,
  }).eq("id", payment.id);
  await supabase.from("refund").update({
    refunded_at: new Date().toISOString(),
    location_id: payment.location_id,
  }).eq("id", refundRow.id);

  return new OkResponse({ success: true, refund_id: refundRow.id, return_order_id: returnOrderId });
});
