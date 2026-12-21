import type { PaymentProvider, PaymentProviderName } from "./types.ts";
import { stripeAdapter } from "./stripe/adapter.ts";
import { mollieAdapter } from "./mollie/adapter.ts";

export function paymentProvider(name: PaymentProviderName): PaymentProvider {
  if (name === "mollie") return mollieAdapter;
  if (name === "stripe") return stripeAdapter;
  throw new Error(`No online adapter for ${name}`);
}

export type { PaymentProvider, PaymentProviderName } from "./types.ts";
