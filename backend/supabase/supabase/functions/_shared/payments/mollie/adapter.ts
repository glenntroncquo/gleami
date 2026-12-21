import type { PaymentProvider, OnlinePaymentInput, OnlinePaymentResult, RefundInput, RefundResult, ParsedWebhook } from "../types.ts";
import { mollieAccessToken } from "./token.ts";

export const mollieAdapter: PaymentProvider = {
  name: "mollie",
  async createOnlinePayment(input: OnlinePaymentInput): Promise<OnlinePaymentResult> {
    const token = await mollieAccessToken(input.companyId);
    if (!token) throw new Error("Mollie is not connected");
    const response = await fetch("https://api.mollie.com/v2/payments", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": input.idempotencyKey,
      },
      body: JSON.stringify({
        amount: { currency: input.currency.toUpperCase(), value: (input.amountCents / 100).toFixed(2) },
        description: input.description,
        redirectUrl: input.successUrl,
        cancelUrl: input.cancelUrl,
        webhookUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/mollie-webhook`,
        metadata: input.metadata,
      }),
    });
    if (!response.ok) throw new Error(await response.text());
    const payment = await response.json();
    return {
      provider: "mollie",
      providerPaymentId: payment.id,
      checkoutUrl: payment._links?.checkout?.href ?? null,
      clientSecret: null,
    };
  },
  async refund(input: RefundInput): Promise<RefundResult> {
    const token = await mollieAccessToken(input.companyId);
    if (!token) throw new Error("Mollie is not connected");
    const response = await fetch(`https://api.mollie.com/v2/payments/${input.providerPaymentId}/refunds`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": input.idempotencyKey,
      },
      body: JSON.stringify({
        amount: { currency: "EUR", value: (input.amountCents / 100).toFixed(2) },
        description: input.reason ?? "Refund",
      }),
    });
    if (!response.ok) throw new Error(await response.text());
    const refund = await response.json();
    return {
      providerRefundId: refund.id,
      status: refund.status === "refunded" ? "succeeded" : refund.status === "failed" ? "failed" : "pending",
    };
  },
  async parseWebhook(headers: Headers, rawBody: string): Promise<ParsedWebhook> {
    const secret = Deno.env.get("MOLLIE_WEBHOOK_SECRET");
    const signature = headers.get("x-mollie-signature");
    if (secret && signature) {
      const expected = await hmac(secret, rawBody);
      if (expected !== signature) throw new Error("invalid Mollie signature");
    }
    const payload = rawBody.startsWith("{") ? JSON.parse(rawBody) : Object.fromEntries(new URLSearchParams(rawBody));
    const id = payload.id ?? payload.entityId;
    if (!id) return { kind: "ignore" };
    return { kind: "payment", providerPaymentId: id, status: "pending", amountCents: null };
  },
};

async function hmac(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createMollieTerminalPayment(input: {
  companyId: string;
  amountCents: number;
  description: string;
  terminalId: string;
  metadata: Record<string, string>;
  idempotencyKey: string;
}): Promise<{ providerPaymentId: string }> {
  const token = await mollieAccessToken(input.companyId);
  if (!token) throw new Error("Mollie is not connected");
  const response = await fetch("https://api.mollie.com/v2/payments", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Idempotency-Key": input.idempotencyKey,
    },
    body: JSON.stringify({
      amount: { currency: "EUR", value: (input.amountCents / 100).toFixed(2) },
      description: input.description,
      method: "pointofsale",
      terminalId: input.terminalId,
      webhookUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/mollie-webhook`,
      metadata: input.metadata,
    }),
  });
  if (!response.ok) throw new Error(await response.text());
  const payment = await response.json();
  return { providerPaymentId: payment.id };
}
