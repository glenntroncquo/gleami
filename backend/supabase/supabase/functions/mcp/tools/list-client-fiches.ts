import { z } from "npm:zod@^4.3.6";
import type { McpServer } from "npm:@modelcontextprotocol/server@^2.0.0";
import { oneLine, personName, queryOne, queryRows, runTool, wallClock, type UserDb } from "../db.ts";

type ClientRow = { id: string; first_name: string | null; last_name: string | null };

type FicheLine = {
  product_id: string | null;
  product_name: string;
  specification: string | null;
  quantity: number | null;
  unit: string | null;
  note: string | null;
  sort_order: number;
};

type FicheRow = {
  id: string;
  appointment_id: string | null;
  notes: string | null;
  created_at: string;
  client_treatment_fiche_line: FicheLine[] | null;
};

const FICHE_SELECT =
  "id, appointment_id, notes, created_at, client_treatment_fiche_line ( product_id, product_name, specification, quantity, unit, note, sort_order )";

function formatLine(line: FicheLine): string {
  const amount = line.quantity == null
    ? ""
    : [String(line.quantity), line.unit?.trim()].filter(Boolean).join(" ");
  const bits = [
    line.product_name,
    line.specification?.trim(),
    amount,
    line.note?.trim(),
  ].filter(Boolean);
  const idBit = line.product_id ? ` · product_id: ${line.product_id}` : "";
  return `- ${bits.join(" · ")}${idBit}`;
}

function formatFiche(fiche: FicheRow): string {
  const when = wallClock(fiche.created_at);
  const visit = fiche.appointment_id
    ? `visit ${fiche.appointment_id}`
    : "no visit (standalone)";
  const lines = [...(fiche.client_treatment_fiche_line ?? [])]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map(formatLine);
  const header = [
    `${when.date}${when.time ? ` ${when.time}` : ""} · ${visit}`,
    `fiche_id: ${fiche.id}`,
  ];
  if (fiche.notes?.trim()) header.push(`notes: ${oneLine(fiche.notes)}`);
  if (lines.length === 0) header.push("No product lines.");
  else header.push(...lines);
  return header.join("\n");
}

export function registerListClientFiches(server: McpServer, db: UserDb) {
  server.registerTool(
    "list_client_fiches",
    {
      title: "Client treatment fiches",
      description:
        "Read treatment fiches (productfiches) already saved for a client, or the fiche linked to one visit. Pass client_id for recent fiches with their lines, or appointment_id for that visit's fiche. Use this to see what is already recorded before appending more lines.",
      inputSchema: z.object({
        client_id: z.string().uuid().optional(),
        appointment_id: z.string().uuid().optional(),
        limit: z.number().int().min(1).max(20).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    (args) =>
      runTool(async () => {
        if (!args.client_id && !args.appointment_id) {
          return "Pass client_id and/or appointment_id.";
        }
        if (args.appointment_id) {
          const fiche = await queryOne<FicheRow>(
            db.from("client_treatment_fiche").select(FICHE_SELECT)
              .eq("appointment_id", args.appointment_id)
              .maybeSingle(),
          );
          if (!fiche) return "No treatment fiche is saved for that visit yet.";
          return formatFiche(fiche);
        }

        const clientId = args.client_id!;
        const client = await queryOne<ClientRow>(
          db.from("client").select("id, first_name, last_name").eq("id", clientId).maybeSingle(),
        );
        if (!client) return "No client with that id is visible to this login.";
        const limit = args.limit ?? 10;
        const fiches = await queryRows<FicheRow[]>(
          db.from("client_treatment_fiche").select(FICHE_SELECT)
            .eq("client_id", client.id)
            .order("created_at", { ascending: false })
            .limit(limit),
        );
        const header = [
          personName(client.first_name, client.last_name),
          `id: ${client.id}`,
        ];
        if (fiches.length === 0) {
          header.push("No treatment fiches yet.");
          return header.join("\n");
        }
        return `${header.join("\n")}\n\n${fiches.map(formatFiche).join("\n\n")}`;
      }),
  );
}
