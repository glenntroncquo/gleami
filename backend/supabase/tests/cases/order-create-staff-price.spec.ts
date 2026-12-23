import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { calculateTotals } from "../../supabase/functions/_shared/order/commands/create-with-payment/calculate-totals.ts";
import { buildOrderLines } from "../../supabase/functions/_shared/order/commands/create-with-payment/order-lines.ts";

const variantId = "11111111-1111-4111-8111-111111111111";
const serviceId = "22222222-2222-4222-8222-222222222222";
const productId = "33333333-3333-4333-8333-333333333333";

const catalog = {
  variants: new Map([[variantId, { id: variantId, serviceId, price: 100, vatRate: 21 }]]),
  products: new Map([[productId, { id: productId, priceGross: 30, vatRate: 6 }]]),
};

const service = (unit_price: number, discount_amount = 0) => ({
  service_id: serviceId,
  service_variant_id: variantId,
  quantity: 1,
  unit_price,
  vat_rate: 0,
  discount_amount,
});
const product = (unit_price: number, quantity = 1) => ({
  product_id: productId,
  quantity,
  unit_price,
  vat_rate: 0,
  discount_amount: 0,
});

describe("order-create staff price", () => {
  it.each([80, 100, 120, 0])("uses a service price of %d instead of the catalog 100", (price) => {
    const lines = buildOrderLines(null, [service(price)], [], catalog);
    expect(lines[0]?.unit_price).toBe(price);
    expect(calculateTotals(lines).total_amount).toBe(price);
  });

  it("uses the staff price for products", () => {
    const lines = buildOrderLines(null, [], [product(25, 2)], catalog);
    expect(calculateTotals(lines).total_amount).toBe(50);
  });

  it("applies the discount to the staff price and clamps it to the line", () => {
    const totalFor = (discount: number) =>
      calculateTotals(buildOrderLines(null, [service(80, discount)], [], catalog)).total_amount;
    expect(totalFor(10)).toBe(70);
    expect(totalFor(90)).toBe(0);
  });

  it("keeps VAT and service_id from the catalog", () => {
    const lines = buildOrderLines(null, [service(121)], [product(25)], catalog);
    expect(lines.map((line) => line.vat_rate)).toEqual([21, 6]);
    expect(lines[0]?.service_id).toBe(serviceId);
    expect(calculateTotals(lines.slice(0, 1)).tax_amount).toBe(21);
  });

  it("rounds the price to cents", () => {
    expect(buildOrderLines(null, [service(79.999)], [], catalog)[0]?.unit_price).toBe(80);
  });

  it("requires pos:manage, since the caller sets the price", () => {
    const handler = readFileSync(
      "supabase/functions/_shared/order/commands/create-with-payment/handler.ts",
      "utf8",
    );
    expect(handler).toContain('requireLocationPermission(authContext, location.locationId, "pos:manage")');
  });
});
