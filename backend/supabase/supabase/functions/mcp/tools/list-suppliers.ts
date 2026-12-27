import { z } from "npm:zod@^4.3.6";
import type { McpServer } from "npm:@modelcontextprotocol/server@^2.0.0";
import { isShop, queryRows, resolveShop, runTool, shopChoices, type UserDb } from "../db.ts";

type SupplierRow = { id: string; name: string | null };

export function registerListSuppliers(server: McpServer, db: UserDb) {
  server.registerTool(
    "list_suppliers",
    {
      title: "List suppliers",
      description:
        "List suppliers for this salon. Use before receive_stock so invoice receipts reuse an existing supplier instead of creating a duplicate.",
      inputSchema: z.object({
        location_id: z.string().uuid().optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    (args) =>
      runTool(async () => {
        const resolved = await resolveShop(db, args.location_id);
        if (!isShop(resolved)) return shopChoices(resolved.choices);

        const rows = await queryRows<SupplierRow[]>(
          db.from("supplier").select("id, name")
            .eq("company_id", resolved.companyId)
            .order("name", { ascending: true })
            .limit(200),
        );
        if (rows.length === 0) {
          return "No suppliers yet. receive_stock can create one from supplier_name.";
        }
        return rows.map((supplier) => {
          const name = (supplier.name ?? "").trim() || "Supplier";
          return `${name}\nid: ${supplier.id}`;
        }).join("\n");
      }),
  );
}
