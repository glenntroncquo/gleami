import { z } from "npm:zod@^4.3.6";
import type { McpServer } from "npm:@modelcontextprotocol/server@^2.0.0";
import { isShop, queryRows, resolveShop, runTool, shopChoices, type UserDb } from "../db.ts";

type ProductRow = {
  id: string;
  name: string | null;
  kind: string | null;
  product_line: { id: string; name: string | null } | null;
};

type BrandRow = { id: string; name: string | null };

export function registerSearchProducts(server: McpServer, db: UserDb) {
  server.registerTool(
    "search_products",
    {
      title: "Find a catalog product",
      description:
        "Search the salon's active products by name or brand (product line). Use this before save_treatment_fiche when a product might be in the catalog, so you can pass product_id. If nothing clear matches, keep free-text product_name and omit product_id. At least 2 characters. Soft-deleted and inactive products are hidden.",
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
        const safe = args.query.replace(/[%_,']/g, " ").trim();
        const pattern = `%${safe}%`;
        const brands = await queryRows<BrandRow[]>(
          db.from("product_line").select("id, name")
            .eq("company_id", resolved.companyId)
            .or(`name.ilike.${pattern}`)
            .limit(20),
        );
        const brandIds = brands.map((brand) => brand.id);
        const nameFilter = `name.ilike.${pattern}`;
        const filter = brandIds.length > 0
          ? `${nameFilter},product_line_id.in.(${brandIds.join(",")})`
          : nameFilter;
        const rows = await queryRows<ProductRow[]>(
          db.from("product").select("id, name, kind, product_line:product_line_id ( id, name )")
            .eq("company_id", resolved.companyId)
            .eq("active", true)
            .eq("is_deleted", false)
            .or(filter)
            .order("name", { ascending: true })
            .limit(20),
        );
        if (rows.length === 0) {
          return `No active product matches "${args.query}". Use free-text product_name on the fiche.`;
        }
        return rows.map((product) => {
          const brand = product.product_line?.name?.trim();
          const name = (product.name ?? "").trim() || "Product";
          const label = brand ? `${brand} · ${name}` : name;
          const kind = product.kind ? ` · ${product.kind}` : "";
          return `${label}${kind}\nid: ${product.id}`;
        }).join("\n");
      }),
  );
}
