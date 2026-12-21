import type Stripe from "stripe";
import { orderRepository, type PaymentRef } from "../../repository.ts";
import { stripe } from "../../../infrastructure/stripe/client.ts";
import { cardDetailsFromCharge } from "./card-details.ts";
import { planPaymentWebhookAction, type PaymentTarget } from "./plan-action.ts";

export type PaymentWebhookOutcome =
  | { outcome: "updated"; paymentId: string; orderId: string | null; status: string }
  | { outcome: "linked"; paymentId: string; orderId: string | null }
  | { outcome: "transition_ignored"; paymentId: string; currentStatus: string | null; attempted: string }
  | { outcome: "payment_not_found" }
  | { outcome: "unhandled_event_type"; eventType: string };

async function findPayment(target: PaymentTarget): Promise<PaymentRef | null> {
  if (target.paymentIntentId) {
    const byIntent = await orderRepository.findPaymentByProviderIntentId(target.paymentIntentId);
    if (byIntent) return byIntent;
  }
  if (target.paymentId) {
    const byId = await orderRepository.findPaymentById(target.paymentId);
    if (byId) return byId;
  }
  if (target.checkoutSessionId) {
    return await orderRepository.findPaymentByCheckoutSessionId(target.checkoutSessionId);
  }
  return null;
}

/** Card details are a nice-to-have; a Stripe lookup failure must not block the status update. */
async function loadCharge(
  chargeId: string | null,
  paymentIntentId: string | null,
  connectedAccountId?: string | null,
): Promise<Stripe.Charge | null> {
  const opts = connectedAccountId ? { stripeAccount: connectedAccountId } : undefined;
  try {
    if (chargeId) {
      return await stripe.charges.retrieve(chargeId, {}, opts);
    }
    if (paymentIntentId) {
      const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
        expand: ["latest_charge"],
      }, opts);
      const latest = paymentIntent.latest_charge;
      return latest && typeof latest !== "string" ? latest : null;
    }
  } catch (error) {
    console.error("Could not load Stripe charge for card details:", error);
  }
  return null;
}

export async function handlePaymentWebhookEvent(event: Stripe.Event): Promise<PaymentWebhookOutcome> {
  const action = planPaymentWebhookAction(event);
  if (action.kind === "ignore") {
    return { outcome: "unhandled_event_type", eventType: action.eventType };
  }

  const payment = await findPayment(action);
  if (!payment) {
    return { outcome: "payment_not_found" };
  }

  if (action.paymentIntentId && !payment.providerPaymentIntentId) {
    await orderRepository.linkPaymentIntent(payment.id, action.paymentIntentId);
  }

  if (action.kind === "link") {
    return { outcome: "linked", paymentId: payment.id, orderId: payment.orderId };
  }

  let applied: boolean;
  if (action.kind === "succeeded") {
    const charge = await loadCharge(action.chargeId, action.paymentIntentId, event.account ?? null);
    const cardDetails = cardDetailsFromCharge(charge);
    const paidAt = charge?.created
      ? new Date(charge.created * 1000).toISOString()
      : new Date(event.created * 1000).toISOString();
    const amount = action.amountCents != null ? action.amountCents / 100 : null;

    applied = await orderRepository.markPaymentSucceeded(payment.id, {
      ...(amount != null && { amount, amountGross: amount }),
      providerChargeId: charge?.id ?? null,
      lastFourDigits: cardDetails.lastFourDigits,
      cardType: cardDetails.cardType,
      cardBrand: cardDetails.cardBrand,
      paidAt,
    });
  } else if (action.kind === "failed") {
    applied = await orderRepository.markPaymentFailed(payment.id);
  } else {
    applied = await orderRepository.markPaymentCanceled(payment.id);
  }

  if (!applied) {
    return {
      outcome: "transition_ignored",
      paymentId: payment.id,
      currentStatus: payment.status,
      attempted: action.kind,
    };
  }

  if (action.kind === "succeeded") {
    await issueDepositReceipt(payment.id);
  }

  return { outcome: "updated", paymentId: payment.id, orderId: payment.orderId, status: action.kind };
}

/** A paid booking deposit is its own finalized receipt. */
async function issueDepositReceipt(paymentId: string): Promise<void> {
  const { supabaseAdmin } = await import("../../../infrastructure/supabase/client.ts");
  const { data: payment } = await supabaseAdmin
    .from("payment")
    .select("id, company_id, location_id, appointment_id, order_id, amount, payment_method")
    .eq("id", paymentId)
    .maybeSingle();
  if (!payment || payment.payment_method !== "deposit" || payment.order_id || !payment.appointment_id) {
    return;
  }

  const amount = Number(payment.amount ?? 0);
  const { data: order, error } = await supabaseAdmin
    .from("order")
    .insert({
      company_id: payment.company_id,
      location_id: payment.location_id,
      status: "pending",
      payment_status: "unpaid",
      total_amount: amount,
      subtotal: amount,
      amount_paid: 0,
    })
    .select("id")
    .single();
  if (error || !order) {
    console.error("Could not create deposit receipt", error);
    return;
  }

  await supabaseAdmin.from("order_item").insert({
    order_id: order.id,
    company_id: payment.company_id,
    location_id: payment.location_id,
    appointment_id: payment.appointment_id,
    quantity: 1,
    unit_price: amount,
    total: amount,
    vat_rate: 21,
    item_type: "deposit",
    item_name: "Voorschot",
  });
  await supabaseAdmin.from("payment").update({ order_id: order.id }).eq("id", payment.id);
  await supabaseAdmin.rpc("finalize_order", { p_order_id: order.id });
}
