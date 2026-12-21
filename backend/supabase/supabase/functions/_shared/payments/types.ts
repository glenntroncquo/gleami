export type PaymentProviderName = "stripe" | "mollie" | "cash";

export type OnlinePaymentInput = {
  companyId: string;
  amountCents: number;
  currency: string;
  description: string;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string | null;
  metadata: Record<string, string>;
  idempotencyKey: string;
};

export type OnlinePaymentResult = {
  provider: PaymentProviderName;
  providerPaymentId: string;
  checkoutUrl: string | null;
  clientSecret: string | null;
};

export type RefundInput = {
  companyId: string;
  providerPaymentId: string;
  amountCents: number;
  reason?: string;
  idempotencyKey: string;
};

export type RefundResult = {
  providerRefundId: string;
  status: "pending" | "succeeded" | "failed";
};

export type ParsedWebhook =
  | { kind: "payment"; providerPaymentId: string; status: "succeeded" | "failed" | "canceled" | "pending"; amountCents: number | null }
  | { kind: "refund"; providerRefundId: string; providerPaymentId: string | null; status: "succeeded" | "failed" | "pending" }
  | { kind: "dispute"; providerDisputeId: string; providerPaymentId: string | null; status: string; amountCents: number | null }
  | { kind: "ignore" };

export interface PaymentProvider {
  name: PaymentProviderName;
  createOnlinePayment(input: OnlinePaymentInput): Promise<OnlinePaymentResult>;
  refund(input: RefundInput): Promise<RefundResult>;
  parseWebhook(headers: Headers, rawBody: string): Promise<ParsedWebhook>;
}
