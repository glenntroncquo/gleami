import { z } from "npm:zod@^4.3.6";
import type { McpServer } from "npm:@modelcontextprotocol/server@^2.0.0";
import { isShop, queryRows, resolveShop, runTool, shopChoices, type UserDb } from "../db.ts";
import {
  buildBrandSearchOrFilter,
  buildProductSearchOrFilter,
  buildSearchPatterns,
  normalizeCatalogName,
  scoreProductMatch,
} from "./catalog-helpers.ts";

type BrandRow = { id: string; name: string | null; is_active: boolean | null };

type ProductRow = {
  id: string;
  name: string | null;
  kind: string | null;
  sku: string | null;
  barcode: string | null;
  product_line_id: string | null;
  product_line: { id: string; name: string | null } | null;
};

type VariantRow = { id: string; product_id: string; sku: string | null };
type LevelRow = { variant_id: string; on_hand: number | null };

export function registerSearchProducts(server: McpServer, db: UserDb) {
  server.registerTool(
    "search_products",
    {
      title: "Find a catalog product",
      description:
        "Search the salon's active products by name, brand (product line), SKU, or barcode. Use before save_treatment_fiche, create_products (to avoid duplicates), or receive_stock (to match invoice lines). Apostrophes are handled (L'Oréal / loreal). Soft-deleted and inactive products are hidden. At least 2 characters.",
      inputSchema: z.object({
        query: z.string().trim().min(2).max(80),
        location_id: z.string().uuid().optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    (args) =>
      runTool(async () => {
        const resolved = await resolveShop(db, args.location_id);
        if (!isShop(resolved)) return shopChoices(resolved.choices);

        const patterns = buildSearchPatterns(args.query);
        if (patterns.length === 0) {
          return `No active product matches "${args.query}".`;
        }

        const allBrands = await queryRows<BrandRow[]>(
          db.from("product_line").select("id, name, is_active")
            .eq("company_id", resolved.companyId)
            .limit(200),
        );
        const needle = normalizeCatalogName(args.query);
        const brandIds = new Set<string>();
        for (const brand of allBrands) {
          if (brand.is_active === false) continue;
          const normalized = normalizeCatalogName(brand.name);
          if (!normalized) continue;
          if (
            normalized === needle ||
            normalized.includes(needle) ||
            needle.includes(normalized) ||
            patterns.some((pattern) => {
              const token = normalizeCatalogName(pattern.replace(/%/g, "").replace(/_/g, ""));
              return token.length >= 2 && normalized.includes(token);
            })
          ) {
            brandIds.add(brand.id);
          }
        }

        // Also catch brands via SQL when the query still has letters around an apostrophe.
        const brandFilter = buildBrandSearchOrFilter(patterns);
        if (brandFilter) {
          const sqlBrands = await queryRows<BrandRow[]>(
            db.from("product_line").select("id, name, is_active")
              .eq("company_id", resolved.companyId)
              .or(brandFilter)
              .limit(20),
          );
          for (const brand of sqlBrands) {
            if (brand.is_active !== false) brandIds.add(brand.id);
          }
        }

        const filter = buildProductSearchOrFilter(patterns, [...brandIds]);
        const rows = await queryRows<ProductRow[]>(
          db.from("product").select(
            "id, name, kind, sku, barcode, product_line_id, product_line:product_line_id ( id, name )",
          )
            .eq("company_id", resolved.companyId)
            .eq("active", true)
            .eq("is_deleted", false)
            .or(filter)
            .order("name", { ascending: true })
            .limit(40),
        );

        const ranked = rows
          .map((product) => ({ product, score: scoreProductMatch(product, args.query) }))
          .filter((row) => row.score > 0 || brandIds.has(row.product.product_line_id ?? ""))
          .sort((a, b) => b.score - a.score || (a.product.name ?? "").localeCompare(b.product.name ?? ""))
          .slice(0, 20)
          .map((row) => row.product);

        if (ranked.length === 0) {
          return `No active product matches "${args.query}". Use free-text product_name on a fiche, or create_products if it should be in the catalog.`;
        }

        const variants = await queryRows<VariantRow[]>(
          db.from("product_variant").select("id, product_id, sku")
            .eq("company_id", resolved.companyId)
            .eq("is_default", true)
            .eq("is_deleted", false)
            .in("product_id", ranked.map((product) => product.id)),
        );
        const variantByProduct = new Map(variants.map((variant) => [variant.product_id, variant]));
        const levels = variants.length === 0
          ? []
          : await queryRows<LevelRow[]>(
            db.from("inventory_level").select("variant_id, on_hand")
              .eq("location_id", resolved.id)
              .in("variant_id", variants.map((variant) => variant.id)),
          );
        const onHandByVariant = new Map(levels.map((level) => [level.variant_id, Number(level.on_hand ?? 0)]));

        return ranked.map((product) => {
          const brand = product.product_line?.name?.trim();
          const name = (product.name ?? "").trim() || "Product";
          const label = brand ? `${brand} · ${name}` : name;
          const meta = [
            product.kind ? `kind ${product.kind}` : null,
            product.sku ? `sku ${product.sku}` : null,
            product.barcode ? `barcode ${product.barcode}` : null,
            brand ? `line ${brand}` : null,
          ].filter(Boolean);
          const variant = variantByProduct.get(product.id);
          const stock = variant
            ? ` · stock ${onHandByVariant.get(variant.id) ?? 0} at this shop`
            : "";
          return `${label}${meta.length ? ` · ${meta.join(" · ")}` : ""}${stock}\nid: ${product.id}`;
        }).join("\n");
      }),
  );
}
