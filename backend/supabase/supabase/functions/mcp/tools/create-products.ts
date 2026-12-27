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
  findLineByName,
  findSupplierByName,
  friendlyCatalogError,
  normalizeCreateProductsBatch,
  partitionDuplicateProducts,
  type NormalizedCreateProduct,
  type ProductKind,
  type ProductUnit,
} from "./catalog-helpers.ts";

type LineRow = { id: string; name: string | null; is_active: boolean | null };
type ProductRow = { id: string; name: string | null; product_line_id: string | null };
type VariantRow = { id: string; product_id: string };
type SupplierRow = { id: string; name: string | null };

const kindSchema = z.enum(["retail", "professional", "both"]);
const unitSchema = z.enum(["piece", "ml", "g"]);

const productItemSchema = z.object({
  name: z.string().trim().min(1).max(120),
  sku: z.string().trim().max(80).optional().nullable(),
  barcode: z.string().trim().max(80).optional().nullable(),
  description: z.string().trim().max(500).optional().nullable(),
  price_gross: z.number().nonnegative().optional().nullable(),
  price_net: z.number().nonnegative().optional().nullable(),
  cost_price: z.number().nonnegative().optional().nullable(),
  vat_rate: z.number().nonnegative().optional().nullable(),
  kind: kindSchema.optional(),
  unit_of_measure: unitSchema.optional(),
  content_size: z.number().positive().optional().nullable(),
  product_category_id: z.string().uuid().optional().nullable(),
  product_line_id: z.string().uuid().optional().nullable(),
  product_line_name: z.string().trim().max(120).optional().nullable(),
  initial_stock: z.number().positive().optional().nullable(),
  supplier_id: z.string().uuid().optional().nullable(),
  supplier_name: z.string().trim().max(120).optional().nullable(),
});

async function ensureProductLine(
  db: UserDb,
  companyId: string,
  product: NormalizedCreateProduct,
  cache: Map<string, string>,
): Promise<{ id: string | null; created: boolean; name: string | null }> {
  if (product.product_line_id) {
    const existing = await queryOne<LineRow>(
      db.from("product_line").select("id, name, is_active")
        .eq("id", product.product_line_id)
        .eq("company_id", companyId)
        .maybeSingle(),
    );
    if (!existing) throw new Error(`No product line with id ${product.product_line_id}.`);
    if (existing.is_active === false) {
      const { error } = await db.from("product_line").update({ is_active: true }).eq("id", existing.id);
      if (error) throw new Error(friendlyCatalogError(error, "manage product lines"));
    }
    return { id: existing.id, created: false, name: existing.name };
  }

  const lineName = product.product_line_name?.trim() || null;
  if (!lineName) return { id: null, created: false, name: null };

  const cacheKey = lineName.toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached) return { id: cached, created: false, name: lineName };

  const lines = await queryRows<LineRow[]>(
    db.from("product_line").select("id, name, is_active").eq("company_id", companyId),
  );
  const existing = findLineByName(lines, lineName);
  if (existing) {
    if (existing.is_active === false) {
      const { error } = await db.from("product_line").update({ is_active: true }).eq("id", existing.id);
      if (error) throw new Error(friendlyCatalogError(error, "manage product lines"));
    }
    cache.set(cacheKey, existing.id);
    return { id: existing.id, created: false, name: existing.name };
  }

  const { data, error } = await db.from("product_line").insert({
    company_id: companyId,
    name: lineName,
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).select("id, name").single();
  if (error || !data) throw new Error(friendlyCatalogError(error ?? { message: "" }, "create a product line"));
  const created = data as LineRow;
  cache.set(cacheKey, created.id);
  return { id: created.id, created: true, name: created.name };
}

async function ensureSupplier(
  db: UserDb,
  companyId: string,
  supplierId: string | null,
  supplierName: string | null,
  cache: Map<string, string>,
): Promise<string | null> {
  if (supplierId) {
    const existing = await queryOne<SupplierRow>(
      db.from("supplier").select("id, name")
        .eq("id", supplierId)
        .eq("company_id", companyId)
        .maybeSingle(),
    );
    if (!existing) throw new Error(`No supplier with id ${supplierId}.`);
    return existing.id;
  }
  const name = supplierName?.trim() || null;
  if (!name) return null;

  const cacheKey = name.toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const suppliers = await queryRows<SupplierRow[]>(
    db.from("supplier").select("id, name").eq("company_id", companyId),
  );
  const existing = findSupplierByName(suppliers, name);
  if (existing) {
    cache.set(cacheKey, existing.id);
    return existing.id;
  }

  const { data, error } = await db.from("supplier").insert({
    company_id: companyId,
    name,
  }).select("id, name").single();
  if (error || !data) throw new Error(friendlyCatalogError(error ?? { message: "" }, "create a supplier"));
  const created = data as SupplierRow;
  cache.set(cacheKey, created.id);
  return created.id;
}

async function addInitialStock(
  db: UserDb,
  opts: {
    productId: string;
    locationId: string;
    quantity: number;
    unitCost: number | null;
    supplierId: string | null;
    note: string | null;
  },
): Promise<string> {
  const variant = await queryOne<VariantRow>(
    db.from("product_variant").select("id, product_id")
      .eq("product_id", opts.productId)
      .eq("is_default", true)
      .eq("is_deleted", false)
      .maybeSingle(),
  );
  if (!variant) throw new Error("Default variant was not created for the new product.");

  if (opts.supplierId) {
    const { data, error } = await db.rpc("record_purchase_receipt", {
      p_location_id: opts.locationId,
      p_supplier_id: opts.supplierId,
      p_lines: [{
        variant_id: variant.id,
        quantity: opts.quantity,
        unit_cost: opts.unitCost,
      }],
      p_notes: opts.note,
    });
    if (error) throw new Error(friendlyCatalogError(error, "receive stock"));
    const po = data as { id?: string } | null;
    return `received ${opts.quantity} via purchase receipt${po?.id ? ` ${po.id}` : ""}`;
  }

  const { error } = await db.rpc("record_opening_balance", {
    p_variant_id: variant.id,
    p_location_id: opts.locationId,
    p_quantity: opts.quantity,
    p_unit_cost: opts.unitCost,
  });
  if (error) throw new Error(friendlyCatalogError(error, "set opening stock"));
  return `opening stock ${opts.quantity}`;
}

export function registerCreateProducts(server: McpServer, db: UserDb) {
  server.registerTool(
    "create_products",
    {
      title: "Create catalog products in bulk",
      description:
        "Create 1–50 catalog products, optionally under one shared product_line_name / product_line_id (e.g. L'Oréal Paris + shades 1.0, 2.0, 3.0). Defaults kind to professional (color/backbar). Prices are optional/null. ALWAYS confirm the product line, product names/codes, kind, and prices with the user before calling. If they did not mention stock quantities, ask whether they also want stock added (and how many of each) before calling. Reuses an existing product line when the name matches (case/apostrophe-insensitive). Skips duplicates with the same name under the same line. Optional initial_stock uses record_opening_balance, or record_purchase_receipt when a supplier is provided.",
      inputSchema: z.object({
        products: z.array(productItemSchema).min(1).max(50),
        product_line_id: z.string().uuid().optional().nullable(),
        product_line_name: z.string().trim().max(120).optional().nullable(),
        product_category_id: z.string().uuid().optional().nullable(),
        kind: kindSchema.optional(),
        unit_of_measure: unitSchema.optional(),
        content_size: z.number().positive().optional().nullable(),
        vat_rate: z.number().nonnegative().optional().nullable(),
        location_id: z.string().uuid().optional(),
        supplier_id: z.string().uuid().optional().nullable(),
        supplier_name: z.string().trim().max(120).optional().nullable(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    (args) =>
      runTool(async () => {
        const normalized = normalizeCreateProductsBatch({
          products: args.products,
          product_line_id: args.product_line_id,
          product_line_name: args.product_line_name,
          product_category_id: args.product_category_id,
          kind: args.kind as ProductKind | undefined,
          unit_of_measure: args.unit_of_measure as ProductUnit | undefined,
          content_size: args.content_size,
          vat_rate: args.vat_rate,
          location_id: args.location_id,
          supplier_id: args.supplier_id,
          supplier_name: args.supplier_name,
        });
        if (!normalized.ok) return normalized.error;

        const needsStock = normalized.products.some((product) => product.initial_stock != null);
        const resolved = await resolveShop(db, args.location_id);
        if (!isShop(resolved)) return shopChoices(resolved.choices);
        if (!await hasShopPermission(db, resolved.id, "products:manage")) {
          return "This login cannot manage products.";
        }
        if (needsStock && normalized.products.some((p) => p.supplier_id || p.supplier_name)) {
          if (!await hasShopPermission(db, resolved.id, "purchasing:manage")) {
            return "This login cannot receive supplier stock. Omit supplier fields to use opening balance, or ask an owner.";
          }
        }

        const lineCache = new Map<string, string>();
        const supplierCache = new Map<string, string>();
        const createdLines: string[] = [];
        const prepared: Array<NormalizedCreateProduct & { resolved_line_id: string | null; resolved_line_name: string | null }> = [];

        for (const product of normalized.products) {
          const line = await ensureProductLine(db, resolved.companyId, product, lineCache);
          if (line.created && line.name) createdLines.push(line.name);
          prepared.push({
            ...product,
            product_line_id: line.id,
            resolved_line_id: line.id,
            resolved_line_name: line.name,
          });
        }

        const existing = await queryRows<ProductRow[]>(
          db.from("product").select("id, name, product_line_id")
            .eq("company_id", resolved.companyId)
            .eq("is_deleted", false)
            .eq("active", true)
            .limit(5000),
        );
        const { create, skipped } = partitionDuplicateProducts(
          existing,
          prepared.map((product) => ({ ...product, product_line_id: product.resolved_line_id })),
        );

        const createdSummaries: string[] = [];
        const stockSummaries: string[] = [];
        const errors: string[] = [];

        for (const product of create) {
          const row = prepared.find((item) =>
            item.name === product.name && item.resolved_line_id === product.product_line_id
          ) ?? product;

          const { data, error } = await db.from("product").insert({
            company_id: resolved.companyId,
            name: product.name,
            sku: product.sku,
            barcode: product.barcode,
            description: product.description,
            price_gross: product.price_gross,
            price_net: product.price_net,
            cost_price: product.cost_price,
            vat_rate: product.vat_rate,
            stock_qty: 0,
            active: true,
            product_category_id: product.product_category_id,
            product_line_id: product.product_line_id,
            kind: product.kind,
            created_at: new Date().toISOString(),
          }).select("id, name").single();

          if (error || !data) {
            errors.push(`${product.name}: ${friendlyCatalogError(error ?? { message: "" }, "create products")}`);
            continue;
          }

          const created = data as { id: string; name: string | null };
          const variant = await queryOne<VariantRow>(
            db.from("product_variant").select("id, product_id")
              .eq("product_id", created.id)
              .eq("is_default", true)
              .maybeSingle(),
          );
          if (variant && (product.unit_of_measure !== "piece" || product.content_size != null)) {
            const { error: variantError } = await db.from("product_variant").update({
              unit_of_measure: product.unit_of_measure,
              content_size: product.content_size,
              updated_at: new Date().toISOString(),
            }).eq("id", variant.id);
            if (variantError) {
              errors.push(`${product.name}: created, but could not set unit/content (${variantError.message})`);
            }
          }

          const brand = ("resolved_line_name" in row ? row.resolved_line_name : null) || product.product_line_name;
          const label = brand ? `${brand} · ${product.name}` : product.name;
          createdSummaries.push(`${label}\nid: ${created.id}`);

          if (product.initial_stock != null) {
            try {
              const supplierId = await ensureSupplier(
                db,
                resolved.companyId,
                product.supplier_id,
                product.supplier_name,
                supplierCache,
              );
              const stockNote = await addInitialStock(db, {
                productId: created.id,
                locationId: resolved.id,
                quantity: product.initial_stock,
                unitCost: product.cost_price,
                supplierId,
                note: brand ? `Opening stock for ${brand}` : "Opening stock from MCP create_products",
              });
              stockSummaries.push(`${label}: ${stockNote}`);
            } catch (stockError) {
              const message = stockError instanceof Error ? stockError.message : "stock failed";
              errors.push(`${product.name}: created, but stock failed (${message})`);
            }
          }
        }

        const parts: string[] = [];
        if (createdLines.length > 0) {
          parts.push(`Created product line(s): ${[...new Set(createdLines)].join(", ")}`);
        }
        if (createdSummaries.length > 0) {
          parts.push(`Created ${createdSummaries.length} product(s):\n${createdSummaries.join("\n")}`);
        } else {
          parts.push("No new products created.");
        }
        if (skipped.length > 0) {
          parts.push(
            `Skipped ${skipped.length} existing product(s):\n` +
              skipped.map((item) => {
                const brand = item.product.product_line_name;
                const label = brand ? `${brand} · ${item.product.name}` : item.product.name;
                return `${label}\nid: ${item.existing.id}`;
              }).join("\n"),
          );
        }
        if (stockSummaries.length > 0) {
          parts.push(`Stock:\n${stockSummaries.join("\n")}`);
        }
        if (errors.length > 0) {
          parts.push(`Issues:\n${errors.join("\n")}`);
        }
        return parts.join("\n\n");
      }),
  );
}
