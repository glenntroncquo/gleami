import type { CatalogPrices } from "./pricing.ts";
import type { ProductItemInput, ServiceItemInput } from "./schema.ts";

export interface OrderItemDraft {
  appointment_id: string | null;
  appointment_segment_id: string | null;
  service_id: string | null;
  service_variant_id: string | null;
  product_id: string | null;
  quantity: number;
  unit_price: number;
  vat_rate: number;
  discount_amount: number;
}

/** The price staff set at checkout, with the discount clamped to the line total. */
function linePricing(item: { quantity: number; unit_price: number; discount_amount?: number }) {
  const unit_price = Math.round(item.unit_price * 100) / 100;
  return {
    quantity: item.quantity,
    unit_price,
    discount_amount: Math.min(
      Math.max(item.discount_amount || 0, 0),
      item.quantity * unit_price,
    ),
  };
}

/**
 * Prices come from the request: staff adjust them per client at checkout.
 * service_id and VAT come from the catalog. Every requested id must already be
 * resolved in `catalog` (check `catalog.missing` first).
 */
export function buildOrderLines(
  appointmentId: string | null,
  treatments: ServiceItemInput[],
  products: ProductItemInput[],
  catalog: Pick<CatalogPrices, "variants" | "products">,
): OrderItemDraft[] {
  return [
    // HTTP field stays `treatments`. Persist only service_* catalog ids.
    ...treatments.map((treatment): OrderItemDraft => {
      const variant = catalog.variants.get(treatment.service_variant_id)!;
      return {
        appointment_id: appointmentId,
        appointment_segment_id: treatment.appointment_segment_id ?? null,
        service_id: variant.serviceId,
        service_variant_id: treatment.service_variant_id,
        product_id: null,
        vat_rate: variant.vatRate,
        ...linePricing(treatment),
      };
    }),
    ...products.map((product): OrderItemDraft => ({
      appointment_id: null,
      appointment_segment_id: null,
      service_id: null,
      service_variant_id: null,
      product_id: product.product_id,
      vat_rate: catalog.products.get(product.product_id)!.vatRate,
      ...linePricing(product),
    })),
  ];
}
