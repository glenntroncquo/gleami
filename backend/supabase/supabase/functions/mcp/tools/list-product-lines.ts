import { z } from "npm:zod@^4.3.6";
import type { McpServer } from "npm:@modelcontextprotocol/server@^2.0.0";
import { isShop, queryRows, resolveShop, runTool, shopChoices, type UserDb } from "../db.ts";

type LineRow = { id: string; name: string | null };
type CategoryRow = { id: string; name: string | null; company_id: string | null };

export function registerListProductLines(server: McpServer, db: UserDb) {
  server.registerTool(
    "list_product_lines",
    {
      title: "List product lines and categories",
      description:
        "List the salon's active product lines (brands / productlijnen) and product categories. Call this before create_products so you reuse an existing line like \"L'Oréal Paris\" instead of creating a near-duplicate (\"Loreal Paris\").",
      inputSchema: z.object({
        location_id: z.string().uuid().optional(),
        include_categories: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    (args) =>
      runTool(async () => {
        const resolved = await resolveShop(db, args.location_id);
        if (!isShop(resolved)) return shopChoices(resolved.choices);

        const lines = await queryRows<LineRow[]>(
          db.from("product_line").select("id, name")
            .eq("company_id", resolved.companyId)
            .eq("is_active", true)
            .order("name", { ascending: true })
            .limit(200),
        );

        const sections: string[] = [];
        if (lines.length === 0) {
          sections.push("No product lines yet. create_products can create one from product_line_name.");
        } else {
          sections.push(
            `Product lines (${lines.length}):\n` +
              lines.map((line) => `- ${(line.name ?? "").trim() || "Line"}\n  id: ${line.id}`).join("\n"),
          );
        }

        if (args.include_categories !== false) {
          const categories = await queryRows<CategoryRow[]>(
            db.from("product_category").select("id, name, company_id")
              .eq("is_active", true)
              .or(`company_id.eq.${resolved.companyId},company_id.is.null`)
              .order("name", { ascending: true })
              .limit(100),
          );
          if (categories.length > 0) {
            sections.push(
              `Categories (${categories.length}):\n` +
                categories.map((category) => {
                  const scope = category.company_id ? "salon" : "global";
                  return `- ${(category.name ?? "").trim() || "Category"} (${scope})\n  id: ${category.id}`;
                }).join("\n"),
            );
          }
        }

        return sections.join("\n\n");
      }),
  );
}
