import type { PaymentProvider, OnlinePaymentInput, OnlinePaymentResult, RefundInput, RefundResult, ParsedWebhook } from "../types.ts";
import { stripe } from "../../infrastructure/stripe/client.ts";

export const stripeAdapter: PaymentProvider = {
  name: "stripe",
  async createOnlinePayment(input: OnlinePaymentInput): Promise<OnlinePaymentResult> {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      customer_email: input.customerEmail ?? undefined,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: input.currency,
          unit_amount: input.amountCents,
          product_data: { name: input.description },
        },
      }],
      metadata: input.metadata,
    }, { idempotencyKey: input.idempotencyKey });
    return {
      provider: "stripe",
      providerPaymentId: session.id,
      checkoutUrl: session.url,
      clientSecret: null,
    };
  },
  async refund(input: RefundInput): Promise<RefundResult> {
    const refund = await stripe.refunds.create({
      payment_intent: input.providerPaymentId,
      amount: input.amountCents,
      reason: input.reason === "duplicate" || input.reason === "fraudulent" ? input.reason : undefined,
    }, { idempotencyKey: input.idempotencyKey });
    return {
      providerRefundId: refund.id,
      status: refund.status === "succeeded" ? "succeeded" : refund.status === "failed" ? "failed" : "pending",
    };
  },
  async parseWebhook(_headers: Headers, _rawBody: string): Promise<ParsedWebhook> {
    return { kind: "ignore" };
  },
};
