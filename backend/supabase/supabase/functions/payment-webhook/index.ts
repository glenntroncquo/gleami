import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Stripe from "stripe";
import { corsHeaders } from "@/shared/cors";
import { stripe } from "@/shared/stripe";
import { BadResponse, OkResponse } from "@/shared/responses";
import { RepositoryError } from "@/shared/errors";
import { handlePaymentWebhookEvent } from "../_shared/order/commands/handle-payment-webhook/handler.ts";
import { handleAccountUpdatedEvent } from "../_shared/company/commands/sync-account-from-webhook/handler.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const STRIPE_WEBHOOK_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET");
if (!STRIPE_WEBHOOK_SECRET) {
  throw new Error("STRIPE_WEBHOOK_SECRET environment variable is required");
}

// Stripe signs each webhook endpoint with its own secret. The platform
// endpoint ("Your account") and the Connect endpoint ("Connected accounts",
// e.g. account.updated) both point at this function.
const STRIPE_CONNECT_WEBHOOK_SECRET = Deno.env.get("STRIPE_CONNECT_WEBHOOK_SECRET")?.trim();
const webhookSecrets = [STRIPE_WEBHOOK_SECRET, STRIPE_CONNECT_WEBHOOK_SECRET]
  .filter((secret): secret is string => Boolean(secret));

// Deno only has async WebCrypto; the synchronous constructEvent throws on every call.
const cryptoProvider = Stripe.createSubtleCryptoProvider();

// Called directly by Stripe, not by our own frontend or DB triggers - auth
// here is the signature check below, not a Supabase JWT. verify_jwt must be
// disabled for this function (see supabase/config.toml) or Stripe's calls,
// which carry no Supabase token, will never reach this code.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  if (req.method !== "POST") {
    return new BadResponse("Method not allowed", 405, "Only POST requests are allowed");
  }

  try {
    const body = await req.text();
    const signature = req.headers.get("stripe-signature");

    if (!signature) {
      console.error("No stripe-signature header found");
      return new BadResponse("Missing signature", 400, "No stripe-signature header found");
    }

    let event: Stripe.Event | null = null;
    let verificationError = "";
    for (const secret of webhookSecrets) {
      try {
        event = await stripe.webhooks.constructEventAsync(
          body,
          signature,
          secret,
          undefined,
          cryptoProvider,
        );
        break;
      } catch (err: any) {
        verificationError = err.message;
      }
    }
    if (!event) {
      console.error("Webhook signature verification failed:", verificationError);
      return new BadResponse("Invalid signature", 400, verificationError);
    }
    console.log("Webhook signature verified. Event type:", event.type, "Event ID:", event.id);

    if (
      event.type === "charge.refunded"
      || event.type === "refund.created"
      || event.type === "refund.updated"
      || event.type === "refund.failed"
      || event.type === "charge.dispute.created"
      || event.type === "charge.dispute.closed"
    ) {
      await recordStripeMoneyEvent(event);
      return new OkResponse({ success: true, message: "Refund or dispute recorded" });
    }

    if (event.type === "account.updated") {
      const accountResult = await handleAccountUpdatedEvent(event);
      if (accountResult.outcome === "account_not_found") {
        // Acknowledge so Stripe does not retry an event we cannot match.
        console.error(
          "company_payment_account not found for",
          accountResult.providerAccountId,
        );
        return new OkResponse({
          success: true,
          message: "Connected account not found, but webhook acknowledged",
        });
      }

      return new OkResponse({
        success: true,
        message: "Connected account flags updated",
        data: {
          company_id: accountResult.companyId,
          provider: accountResult.provider,
          provider_account_id: accountResult.providerAccountId,
          charges_enabled: accountResult.chargesEnabled,
          payouts_enabled: accountResult.payoutsEnabled,
          details_submitted: accountResult.detailsSubmitted,
        },
      });
    }

    const result = await handlePaymentWebhookEvent(event);

    switch (result.outcome) {
      case "updated":
        return new OkResponse({
          success: true,
          message: "Payment updated successfully",
          data: {
            payment_id: result.paymentId,
            order_id: result.orderId,
            status: result.status,
          },
        });
      case "linked":
        return new OkResponse({
          success: true,
          message: "Payment intent linked; waiting for the payment to settle",
          data: { payment_id: result.paymentId, order_id: result.orderId },
        });
      case "transition_ignored":
        // Late or repeated event, e.g. a failure after the payment already succeeded.
        console.log(
          `Ignored ${result.attempted} for payment ${result.paymentId} in status ${result.currentStatus}`,
        );
        return new OkResponse({
          success: true,
          message: "Payment status left unchanged",
          data: { payment_id: result.paymentId, status: result.currentStatus },
        });
      case "payment_not_found":
        // Acknowledge with 200 so Stripe doesn't keep retrying an event we'll never be able to match.
        console.error("Payment record not found for webhook event");
        return new OkResponse({
          success: true,
          message: "Payment record not found, but webhook acknowledged",
        });
      case "unhandled_event_type":
        console.log(`Unhandled event type: ${result.eventType}`);
        return new OkResponse({
          success: true,
          message: `Event type ${result.eventType} received but not handled`,
        });
    }
  } catch (error: any) {
    if (error instanceof RepositoryError) {
      console.error(error);
      return new BadResponse("Failed to update payment", 500, error.message);
    }

    console.error("Error processing webhook:", error);
    console.error("Stack:", error.stack);

    return new BadResponse(
      "Internal server error",
      500,
      error.message || "An unexpected error occurred",
    );
  }
});

async function recordStripeMoneyEvent(event: Stripe.Event) {
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const object = event.data.object as Stripe.Refund | Stripe.Dispute | Stripe.Charge;
  const paymentIntentId =
    "payment_intent" in object && object.payment_intent
      ? (typeof object.payment_intent === "string" ? object.payment_intent : object.payment_intent.id)
      : null;
  const { data: payment } = paymentIntentId
    ? await supabase.from("payment").select("id, company_id, order_id, amount").eq("provider_payment_intent_id", paymentIntentId).maybeSingle()
    : { data: null };
  if (!payment) return;

  if (event.type.startsWith("refund.") || event.type === "charge.refunded") {
    const refund = event.type === "charge.refunded"
      ? (object as Stripe.Charge).refunds?.data?.[0]
      : object as Stripe.Refund;
    if (!refund) return;
    await supabase.from("refund").upsert({
      company_id: payment.company_id,
      payment_id: payment.id,
      order_id: payment.order_id,
      amount: (refund.amount ?? 0) / 100,
      status: refund.status === "succeeded" ? "succeeded" : refund.status === "failed" ? "failed" : "pending",
      provider: "stripe",
      provider_refund_id: refund.id,
    }, { onConflict: "provider_refund_id" });
    const refunded = event.type === "charge.refunded" && (object as Stripe.Charge).refunded;
    await supabase.from("payment").update({
      status: refunded ? "refunded" : "partially_refunded",
    }).eq("id", payment.id);
    return;
  }

  const dispute = object as Stripe.Dispute;
  await supabase.from("dispute").upsert({
    company_id: payment.company_id,
    payment_id: payment.id,
    provider: "stripe",
    provider_dispute_id: dispute.id,
    amount: (dispute.amount ?? 0) / 100,
    status: dispute.status,
    reason: dispute.reason,
    evidence: {
      order_id: payment.order_id,
      charge: dispute.charge,
    },
  }, { onConflict: "provider,provider_dispute_id" });
  await supabase.from("payment").update({ status: "disputed" }).eq("id", payment.id);
}
