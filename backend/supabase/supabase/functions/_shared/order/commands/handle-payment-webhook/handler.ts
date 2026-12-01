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
async function loadCharge(chargeId: string | null, paymentIntentId: string | null): Promise<Stripe.Charge | null> {
  try {
    if (chargeId) {
      return await stripe.charges.retrieve(chargeId);
    }
    if (paymentIntentId) {
      const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
        expand: ["latest_charge"],
      });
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
    const charge = await loadCharge(action.chargeId, action.paymentIntentId);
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

  return { outcome: "updated", paymentId: payment.id, orderId: payment.orderId, status: action.kind };
}
