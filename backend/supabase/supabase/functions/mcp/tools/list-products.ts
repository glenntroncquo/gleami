import { z } from "npm:zod@^4.3.6";
import type { McpServer } from "npm:@modelcontextprotocol/server@^2.0.0";
import { isShop, queryRows, resolveShop, runTool, shopChoices, type UserDb } from "../db.ts";
import {
  clampProductListLimit,
  findLineByName,
  formatCatalogProductLine,
  isLowStockAtLocation,
  summarizeProductListHeader,
} from "./catalog-helpers.ts";

type LineRow = { id: string; name: string | null; is_active: boolean | null };

type ProductRow = {
  id: string;
  name: string | null;
  kind: string | null;
  sku: string | null;
  barcode: string | null;
  price_gross: number | null;
  product_line_id: string | null;
  product_line: { id: string; name: string | null } | null;
};

type VariantRow = { id: string; product_id: string };
type LevelRow = {
  variant_id: string;
  on_hand: number | null;
  committed: number | null;
  reorder_point: number | null;
};

const FETCH_CAP = 500;

export function registerListProducts(server: McpServer, db: UserDb) {
  server.registerTool(
    "list_products",
    {
      title: "Browse catalog products and stock",
      description:
        "List active, non-deleted catalog products with current stock at this shop (from inventory_level). Use for \"which products do we have?\" / \"what is the stock?\" without a search query. Optionally filter by product_line_id or product_line_name, kind, or low_stock_only. Default limit 50 (max 100); returns total count and a truncation note when more exist. For a specific name/code use search_products instead.",
      inputSchema: z.object({
        location_id: z.string().uuid().optional(),
        product_line_id: z.string().uuid().optional(),
        product_line_name: z.string().trim().min(1).max(120).optional(),
        kind: z.enum(["retail", "professional", "both"]).optional(),
        low_stock_only: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    (args) =>
      runTool(async () => {
        const resolved = await resolveShop(db, args.location_id);
        if (!isShop(resolved)) return shopChoices(resolved.choices);

        const limit = clampProductListLimit(args.limit);
        let lineId = args.product_line_id ?? null;
        let lineLabel: string | null = null;

        if (args.product_line_name && !lineId) {
          const lines = await queryRows<LineRow[]>(
            db.from("product_line").select("id, name, is_active")
              .eq("company_id", resolved.companyId)
              .limit(200),
          );
          const match = findLineByName(lines, args.product_line_name);
          if (!match || match.is_active === false) {
            return `No active product line matches "${args.product_line_name}". Try list_product_lines.`;
          }
          lineId = match.id;
          lineLabel = match.name;
        } else if (lineId) {
          const lines = await queryRows<LineRow[]>(
            db.from("product_line").select("id, name, is_active")
              .eq("company_id", resolved.companyId)
              .eq("id", lineId)
              .limit(1),
          );
          lineLabel = lines[0]?.name ?? lineId;
        }

        let query = db.from("product").select(
          "id, name, kind, sku, barcode, price_gross, product_line_id, product_line:product_line_id ( id, name )",
        )
          .eq("company_id", resolved.companyId)
          .eq("active", true)
          .eq("is_deleted", false);

        if (lineId) query = query.eq("product_line_id", lineId);
        if (args.kind) query = query.eq("kind", args.kind);

        const rows = await queryRows<ProductRow[]>(
          query.order("name", { ascending: true }).limit(FETCH_CAP),
        );

        const variants = rows.length === 0
          ? []
          : await queryRows<VariantRow[]>(
            db.from("product_variant").select("id, product_id")
              .eq("company_id", resolved.companyId)
              .eq("is_default", true)
              .eq("is_deleted", false)
              .in("product_id", rows.map((product) => product.id)),
          );
        const variantByProduct = new Map(variants.map((variant) => [variant.product_id, variant.id]));
        const levels = variants.length === 0
          ? []
          : await queryRows<LevelRow[]>(
            db.from("inventory_level").select("variant_id, on_hand, committed, reorder_point")
              .eq("location_id", resolved.id)
              .in("variant_id", variants.map((variant) => variant.id)),
          );
        const levelByVariant = new Map(levels.map((level) => [level.variant_id, level]));

        const enriched = rows.map((product) => {
          const variantId = variantByProduct.get(product.id);
          const level = variantId ? levelByVariant.get(variantId) : undefined;
          const onHand = Number(level?.on_hand ?? 0);
          const committed = Number(level?.committed ?? 0);
          return {
            product,
            stock: onHand,
            low: isLowStockAtLocation(onHand, level?.reorder_point ?? null, committed),
          };
        });

        const filtered = args.low_stock_only
          ? enriched.filter((row) => row.low)
          : enriched;

        filtered.sort((a, b) => {
          const brandA = a.product.product_line?.name ?? "";
          const brandB = b.product.product_line?.name ?? "";
          return brandA.localeCompare(brandB) || (a.product.name ?? "").localeCompare(b.product.name ?? "");
        });

        const total = filtered.length;
        const shownRows = filtered.slice(0, limit);
        const filterBits = [
          lineLabel ? `line ${lineLabel}` : null,
          args.kind ? `kind ${args.kind}` : null,
          args.low_stock_only ? "low stock only" : null,
        ].filter(Boolean);
        const header = summarizeProductListHeader({
          shown: shownRows.length,
          total,
          shopName: resolved.name,
          filterNote: filterBits.length ? filterBits.join(", ") : null,
        });

        if (total === 0) return header;

        const body = shownRows.map(({ product, stock }) =>
          formatCatalogProductLine({
            id: product.id,
            name: product.name,
            product_line: product.product_line,
            kind: product.kind,
            price_gross: product.price_gross,
            stock,
          })
        ).join("\n");

        const cappedNote = rows.length >= FETCH_CAP
          ? `\n(Catalog scan capped at ${FETCH_CAP} products before filtering; narrow by product_line_name if needed.)`
          : "";

        return `${header}\n${body}${cappedNote}`;
      }),
  );
}
