import type Stripe from "stripe";

export type PaymentTarget = {
  paymentIntentId: string | null;
  /** payment.id we put in Stripe metadata when creating the PaymentIntent or Checkout Session. */
  paymentId: string | null;
  checkoutSessionId: string | null;
};

export type PaymentWebhookAction =
  | ({ kind: "succeeded"; amountCents: number | null; chargeId: string | null } & PaymentTarget)
  | ({ kind: "failed" } & PaymentTarget)
  | ({ kind: "canceled" } & PaymentTarget)
  /** Checkout finished but an async payment method has not settled yet. */
  | ({ kind: "link" } & PaymentTarget)
  | { kind: "ignore"; eventType: string };

export type PaymentStatus = "pending" | "succeeded" | "failed" | "refunded";

/**
 * Statuses a payment may move out of for each outcome. A late "failed" or
 * "canceled" event must never undo a payment that already succeeded, and
 * nothing here may undo a refund. Repeating "succeeded" is allowed so a
 * second event can fill in card details.
 */
export const ALLOWED_FROM: Record<"succeeded" | "failed" | "canceled", PaymentStatus[]> = {
  succeeded: ["pending", "failed", "succeeded"],
  failed: ["pending", "failed"],
  canceled: ["pending", "failed"],
};

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id ?? null;
}

function metadataPaymentId(metadata: Stripe.Metadata | null | undefined): string | null {
  const value = metadata?.payment_id;
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function fromPaymentIntent(paymentIntent: Stripe.PaymentIntent): PaymentTarget {
  return {
    paymentIntentId: paymentIntent.id,
    paymentId: metadataPaymentId(paymentIntent.metadata),
    checkoutSessionId: null,
  };
}

function fromCheckoutSession(session: Stripe.Checkout.Session): PaymentTarget {
  return {
    paymentIntentId: idOf(session.payment_intent),
    paymentId: metadataPaymentId(session.metadata),
    checkoutSessionId: session.id,
  };
}

export function planPaymentWebhookAction(event: Stripe.Event): PaymentWebhookAction {
  switch (event.type) {
    case "payment_intent.succeeded": {
      const paymentIntent = event.data.object;
      return {
        kind: "succeeded",
        ...fromPaymentIntent(paymentIntent),
        amountCents: paymentIntent.amount_received || paymentIntent.amount,
        chargeId: idOf(paymentIntent.latest_charge),
      };
    }
    case "payment_intent.payment_failed":
      return { kind: "failed", ...fromPaymentIntent(event.data.object) };
    case "payment_intent.canceled":
      return { kind: "canceled", ...fromPaymentIntent(event.data.object) };

    case "checkout.session.completed": {
      const session = event.data.object;
      const target = fromCheckoutSession(session);
      if (session.payment_status === "paid" || session.payment_status === "no_payment_required") {
        return { kind: "succeeded", ...target, amountCents: session.amount_total, chargeId: null };
      }
      return { kind: "link", ...target };
    }
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object;
      return {
        kind: "succeeded",
        ...fromCheckoutSession(session),
        amountCents: session.amount_total,
        chargeId: null,
      };
    }
    case "checkout.session.async_payment_failed":
      return { kind: "failed", ...fromCheckoutSession(event.data.object) };
    case "checkout.session.expired":
      return { kind: "canceled", ...fromCheckoutSession(event.data.object) };

    default:
      return { kind: "ignore", eventType: event.type };
  }
}
