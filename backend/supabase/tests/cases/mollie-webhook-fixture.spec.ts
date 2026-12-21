import { describe, expect, it } from "vitest";

function parseMollieWebhook(rawBody: string) {
  const payload = rawBody.startsWith("{")
    ? JSON.parse(rawBody)
    : Object.fromEntries(new URLSearchParams(rawBody));
  const id = payload.id ?? payload.entityId;
  if (!id) return { kind: "ignore" as const };
  return {
    kind: "payment" as const,
    providerPaymentId: id,
    status: "pending" as const,
    amountCents: null,
  };
}

describe("Mollie webhook fixture", () => {
  it("reads a classic payment id and ignores an empty body", () => {
    expect(parseMollieWebhook("id=tr_test123")).toEqual({
      kind: "payment",
      providerPaymentId: "tr_test123",
      status: "pending",
      amountCents: null,
    });
    expect(parseMollieWebhook("")).toEqual({ kind: "ignore" });
  });
});
