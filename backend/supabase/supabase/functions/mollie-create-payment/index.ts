import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsHeaders } from "@/shared/cors";
import { BadResponse, OkResponse } from "@/shared/responses";
import { getAuthContext } from "@/shared/auth-context";
import { requireCompanyPermission } from "@/shared/auth-permission";
import { mollieAdapter, createMollieTerminalPayment } from "../_shared/payments/mollie/adapter.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return new BadResponse("Method not allowed", 405);

  const auth = await getAuthContext(req);
  const body = await req.json();
  const companyId = String(body.company_id ?? "");
  await requireCompanyPermission(auth, companyId, "pos:manage");

  const amountCents = Math.round(Number(body.amount ?? 0) * 100);
  if (!(amountCents > 0)) return new BadResponse("INVALID_AMOUNT", 400);
  const idempotencyKey = String(body.idempotency_key ?? crypto.randomUUID());
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  try {
    if (body.terminal_id) {
      const created = await createMollieTerminalPayment({
        companyId,
        amountCents,
        description: String(body.description ?? "Salon payment"),
        terminalId: String(body.terminal_id),
        metadata: { company_id: companyId, order_id: String(body.order_id ?? ""), payment_id: String(body.payment_id ?? "") },
        idempotencyKey,
      });
      if (body.payment_id) {
        await supabase.from("payment").update({
          payment_provider: "mollie",
          provider_payment_intent_id: created.providerPaymentId,
          idempotency_key: idempotencyKey,
        }).eq("id", body.payment_id);
      }
      return new OkResponse({ success: true, provider_payment_id: created.providerPaymentId });
    }

    const created = await mollieAdapter.createOnlinePayment({
      companyId,
      amountCents,
      currency: "eur",
      description: String(body.description ?? "Salon payment"),
      successUrl: String(body.success_url ?? ""),
      cancelUrl: String(body.cancel_url ?? ""),
      customerEmail: body.customer_email ?? null,
      metadata: { company_id: companyId, order_id: String(body.order_id ?? ""), payment_id: String(body.payment_id ?? "") },
      idempotencyKey,
    });
    if (body.payment_id) {
      await supabase.from("payment").update({
        payment_provider: "mollie",
        provider_payment_intent_id: created.providerPaymentId,
        processor_ref: created.providerPaymentId,
        idempotency_key: idempotencyKey,
      }).eq("id", body.payment_id);
    }
    return new OkResponse({ success: true, checkout_url: created.checkoutUrl, provider_payment_id: created.providerPaymentId });
  } catch (error) {
    return new BadResponse("MOLLIE_PAYMENT_FAILED", 502, error instanceof Error ? error.message : "Mollie payment failed");
  }
});
