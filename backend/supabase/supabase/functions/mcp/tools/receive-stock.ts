import { z } from "npm:zod@^4.3.6";
import type { McpServer } from "npm:@modelcontextprotocol/server@^2.0.0";
import {
  hasShopPermission,
  isShop,
  queryOne,
  queryRows,
  resolveShop,
  runTool,
  shopChoices,
  type UserDb,
} from "../db.ts";
import {
  findSupplierByName,
  friendlyCatalogError,
  normalizeReceiveLines,
} from "./catalog-helpers.ts";

type SupplierRow = { id: string; name: string | null };
type ProductRow = {
  id: string;
  name: string | null;
  product_line: { name: string | null } | null;
};
type VariantRow = { id: string; product_id: string };

const lineSchema = z.object({
  product_id: z.string().uuid(),
  quantity: z.number().positive(),
  unit_cost: z.number().nonnegative().optional().nullable(),
});

async function ensureSupplier(
  db: UserDb,
  companyId: string,
  supplierId: string | undefined,
  supplierName: string | undefined,
): Promise<{ id: string; name: string | null; created: boolean }> {
  if (supplierId) {
    const existing = await queryOne<SupplierRow>(
      db.from("supplier").select("id, name")
        .eq("id", supplierId)
        .eq("company_id", companyId)
        .maybeSingle(),
    );
    if (!existing) throw new Error("No supplier with that id is visible to this login.");
    return { id: existing.id, name: existing.name, created: false };
  }

  const name = supplierName?.trim();
  if (!name) {
    throw new Error("Pass supplier_id or supplier_name. Purchase receipts need a supplier.");
  }

  const suppliers = await queryRows<SupplierRow[]>(
    db.from("supplier").select("id, name").eq("company_id", companyId),
  );
  const existing = findSupplierByName(suppliers, name);
  if (existing) return { id: existing.id, name: existing.name, created: false };

  const { data, error } = await db.from("supplier").insert({
    company_id: companyId,
    name,
  }).select("id, name").single();
  if (error || !data) throw new Error(friendlyCatalogError(error ?? { message: "" }, "create a supplier"));
  const created = data as SupplierRow;
  return { id: created.id, name: created.name, created: true };
}

export function registerReceiveStock(server: McpServer, db: UserDb) {
  server.registerTool(
    "receive_stock",
    {
      title: "Receive stock / book a supplier invoice",
      description:
        "Add received stock for existing catalog products through Gleami's purchase receipt ledger (record_purchase_receipt). For supplier invoices: search_products / list_product_lines first, match each invoice line to a product_id, offer create_products for unmatched lines, then ALWAYS confirm the matched products + quantities (+ optional unit costs / supplier / invoice reference) with the user before calling. Requires supplier_id or supplier_name. location_id optional when the login has one shop.",
      inputSchema: z.object({
        lines: z.array(lineSchema).min(1).max(100),
        location_id: z.string().uuid().optional(),
        supplier_id: z.string().uuid().optional(),
        supplier_name: z.string().trim().max(120).optional(),
        note: z.string().trim().max(500).optional(),
        invoice_reference: z.string().trim().max(120).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    (args) =>
      runTool(async () => {
        const normalized = normalizeReceiveLines(args.lines);
        if (!normalized.ok) return normalized.error;

        const resolved = await resolveShop(db, args.location_id);
        if (!isShop(resolved)) return shopChoices(resolved.choices);
        if (!await hasShopPermission(db, resolved.id, "purchasing:manage")) {
          return "This login cannot receive supplier stock.";
        }

        const supplier = await ensureSupplier(
          db,
          resolved.companyId,
          args.supplier_id,
          args.supplier_name,
        );

        const productIds = normalized.lines.map((line) => line.product_id);
        const products = await queryRows<ProductRow[]>(
          db.from("product").select("id, name, product_line:product_line_id ( name )")
            .eq("company_id", resolved.companyId)
            .eq("is_deleted", false)
            .in("id", productIds),
        );
        const productById = new Map(products.map((product) => [product.id, product]));
        const missing = productIds.filter((id) => !productById.has(id));
        if (missing.length > 0) {
          return `Unknown or inaccessible product_id(s): ${missing.join(", ")}. Search or create them first.`;
        }

        const variants = await queryRows<VariantRow[]>(
          db.from("product_variant").select("id, product_id")
            .eq("company_id", resolved.companyId)
            .eq("is_default", true)
            .eq("is_deleted", false)
            .in("product_id", productIds),
        );
        const variantByProduct = new Map(variants.map((variant) => [variant.product_id, variant.id]));
        const withoutVariant = productIds.filter((id) => !variantByProduct.has(id));
        if (withoutVariant.length > 0) {
          return `No default variant for product_id(s): ${withoutVariant.join(", ")}. Fix those products in the catalog first.`;
        }

        const notes = [args.invoice_reference?.trim() ? `Invoice ${args.invoice_reference.trim()}` : null, args.note?.trim() || null]
          .filter(Boolean)
          .join(" · ") || null;

        const rpcLines = normalized.lines.map((line) => ({
          variant_id: variantByProduct.get(line.product_id)!,
          quantity: line.quantity,
          unit_cost: line.unit_cost,
        }));

        const { data, error } = await db.rpc("record_purchase_receipt", {
          p_location_id: resolved.id,
          p_supplier_id: supplier.id,
          p_lines: rpcLines,
          p_notes: notes,
        });
        if (error) return friendlyCatalogError(error, "receive stock");
        const po = data as { id?: string } | null;

        const lineSummaries = normalized.lines.map((line) => {
          const product = productById.get(line.product_id)!;
          const brand = product.product_line?.name?.trim();
          const name = (product.name ?? "").trim() || product.id;
          const label = brand ? `${brand} · ${name}` : name;
          const cost = line.unit_cost != null ? ` @ ${line.unit_cost}` : "";
          return `- ${label}: +${line.quantity}${cost}\n  id: ${product.id}`;
        });

        const parts = [
          `Stock received at ${resolved.name}.`,
          `supplier: ${(supplier.name ?? "").trim() || supplier.id}${supplier.created ? " (created)" : ""}`,
          po?.id ? `purchase_order_id: ${po.id}` : null,
          notes ? `notes: ${notes}` : null,
          `Lines:\n${lineSummaries.join("\n")}`,
        ].filter(Boolean);
        return parts.join("\n");
      }),
  );
}
