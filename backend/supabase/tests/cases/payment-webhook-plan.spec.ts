import { describe, expect, it } from "vitest";
import {
  ALLOWED_FROM,
  planPaymentWebhookAction,
} from "../../supabase/functions/_shared/order/commands/handle-payment-webhook/plan-action.ts";

// deno-lint-ignore no-explicit-any
function event(type: string, object: Record<string, unknown>): any {
  return { id: "evt_1", type, created: 1_700_000_000, data: { object } };
}

const paymentIntent = {
  id: "pi_1",
  amount: 2500,
  amount_received: 2500,
  latest_charge: "ch_1",
  metadata: { payment_id: "pay-uuid" },
};

const session = {
  id: "cs_test_1",
  payment_intent: "pi_1",
  payment_status: "paid",
  amount_total: 4000,
  metadata: { payment_id: "pay-uuid" },
};

describe("planPaymentWebhookAction", () => {
  it("maps payment_intent.succeeded with charge and metadata payment id", () => {
    expect(planPaymentWebhookAction(event("payment_intent.succeeded", paymentIntent))).toEqual({
      kind: "succeeded",
      paymentIntentId: "pi_1",
      paymentId: "pay-uuid",
      checkoutSessionId: null,
      amountCents: 2500,
      chargeId: "ch_1",
    });
  });

  it("reads an expanded latest_charge object", () => {
    const action = planPaymentWebhookAction(
      event("payment_intent.succeeded", { ...paymentIntent, latest_charge: { id: "ch_2" } }),
    );
    expect(action).toMatchObject({ kind: "succeeded", chargeId: "ch_2" });
  });

  it("maps payment_intent failure and cancel events", () => {
    expect(planPaymentWebhookAction(event("payment_intent.payment_failed", paymentIntent)))
      .toMatchObject({ kind: "failed", paymentIntentId: "pi_1", paymentId: "pay-uuid" });
    expect(planPaymentWebhookAction(event("payment_intent.canceled", paymentIntent)))
      .toMatchObject({ kind: "canceled", paymentIntentId: "pi_1" });
  });

  it("treats a paid checkout session as succeeded and carries the session and intent ids", () => {
    expect(planPaymentWebhookAction(event("checkout.session.completed", session))).toEqual({
      kind: "succeeded",
      paymentIntentId: "pi_1",
      paymentId: "pay-uuid",
      checkoutSessionId: "cs_test_1",
      amountCents: 4000,
      chargeId: null,
    });
  });

  it("only links an unpaid completed session (async payment method)", () => {
    expect(
      planPaymentWebhookAction(event("checkout.session.completed", { ...session, payment_status: "unpaid" })),
    ).toEqual({
      kind: "link",
      paymentIntentId: "pi_1",
      paymentId: "pay-uuid",
      checkoutSessionId: "cs_test_1",
    });
  });

  it("maps async checkout outcomes and expiry", () => {
    expect(planPaymentWebhookAction(event("checkout.session.async_payment_succeeded", session)))
      .toMatchObject({ kind: "succeeded", checkoutSessionId: "cs_test_1" });
    expect(planPaymentWebhookAction(event("checkout.session.async_payment_failed", session)))
      .toMatchObject({ kind: "failed", checkoutSessionId: "cs_test_1" });
    expect(
      planPaymentWebhookAction(event("checkout.session.expired", { ...session, payment_intent: null })),
    ).toMatchObject({ kind: "canceled", paymentIntentId: null, checkoutSessionId: "cs_test_1" });
  });

  it("ignores blank metadata and unrelated events", () => {
    expect(
      planPaymentWebhookAction(event("payment_intent.succeeded", { ...paymentIntent, metadata: { payment_id: " " } })),
    ).toMatchObject({ paymentId: null });
    expect(planPaymentWebhookAction(event("charge.refunded", {}))).toEqual({
      kind: "ignore",
      eventType: "charge.refunded",
    });
  });
});

describe("payment status transitions", () => {
  it("never lets a failure or cancel undo a succeeded payment", () => {
    expect(ALLOWED_FROM.failed).not.toContain("succeeded");
    expect(ALLOWED_FROM.canceled).not.toContain("succeeded");
  });

  it("never undoes a refund", () => {
    for (const allowed of Object.values(ALLOWED_FROM)) {
      expect(allowed).not.toContain("refunded");
    }
  });

  it("lets a pending or failed payment succeed, and a repeat success fill in details", () => {
    expect(ALLOWED_FROM.succeeded).toEqual(expect.arrayContaining(["pending", "failed", "succeeded"]));
  });
});
