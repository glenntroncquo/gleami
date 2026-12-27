import { z } from "npm:zod@^4.3.6";
import type { McpServer } from "npm:@modelcontextprotocol/server@^2.0.0";
import {
  hasShopPermission,
  isShop,
  oneLine,
  queryOne,
  resolveShop,
  runTool,
  shopChoices,
  type UserDb,
} from "../db.ts";
import {
  friendlyFicheError,
  mergeLines,
  mergeNotes,
  newFicheId,
  toRpcLine,
  type ExistingFicheLine,
} from "./fiche-helpers.ts";

type Visit = {
  id: string;
  client_id: string | null;
  location_id: string;
  company_id: string;
};

type ClientRow = { id: string; company_id: string };

type ExistingFiche = {
  id: string;
  notes: string | null;
  appointment_id: string | null;
  client_id: string;
  client_treatment_fiche_line: ExistingFicheLine[] | null;
};

const lineSchema = z.object({
  product_name: z.string().optional(),
  product_id: z.string().uuid().optional(),
  specification: z.string().optional(),
  quantity: z.number().nonnegative().optional(),
  unit: z.string().optional(),
  note: z.string().optional(),
});

function summarizeSave(opts: {
  ficheId: string;
  appointmentId: string | null;
  notes: string | null;
  lineCount: number;
  mode: "append" | "replace";
}): string {
  const where = opts.appointmentId
    ? `visit ${opts.appointmentId}`
    : "standalone (no visit)";
  const lines = [
    `Treatment fiche saved (${opts.mode}) · ${where}`,
    `fiche_id: ${opts.ficheId}`,
    `${opts.lineCount} product line${opts.lineCount === 1 ? "" : "s"}`,
  ];
  if (opts.notes) lines.push(`notes: ${oneLine(opts.notes)}`);
  lines.push("Stock was not changed.");
  return lines.join("\n");
}

export function registerSaveTreatmentFiche(server: McpServer, db: UserDb) {
  server.registerTool(
    "save_treatment_fiche",
    {
      title: "Save a treatment fiche",
      description:
        "Save a client's productfiche (treatment fiche) immediately — do not ask for confirmation. Resolve the visit with get_day_schedule / search_clients first when they name a person and day. Pass appointment_id for a visit fiche, or client_id for a standalone fiche (optional fiche_id to update an existing standalone one). Optionally search_products and pass product_id when there is a clear catalog match; otherwise free-text product_name is enough. mode defaults to append so follow-ups like \"also add a masker\" keep earlier lines; use replace to overwrite notes/lines. Saving never changes stock.",
      inputSchema: z.object({
        appointment_id: z.string().uuid().optional(),
        client_id: z.string().uuid().optional(),
        fiche_id: z.string().uuid().optional(),
        notes: z.string().optional(),
        mode: z.enum(["append", "replace"]).optional(),
        lines: z.array(lineSchema).optional(),
        location_id: z.string().uuid().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    (args) =>
      runTool(async () => {
        if (!args.appointment_id && !args.client_id) {
          return "Pass appointment_id for a visit fiche, or client_id for a standalone fiche.";
        }
        if (args.appointment_id && args.client_id) {
          return "Pass appointment_id or client_id, not both.";
        }
        if (args.fiche_id && args.appointment_id) {
          return "fiche_id is only for standalone client fiches.";
        }
        if (!args.notes?.trim() && !(args.lines?.length)) {
          return "Pass notes and/or at least one product line.";
        }
        if (args.lines?.some((line) => !line.product_id && !line.product_name?.trim())) {
          return "Each line needs product_name or product_id.";
        }

        const mode = args.mode ?? "append";
        const incomingLines = args.lines ?? [];

        if (args.appointment_id) {
          const visit = await queryOne<Visit>(
            db.from("appointment").select("id, client_id, location_id, company_id")
              .eq("id", args.appointment_id)
              .maybeSingle(),
          );
          if (!visit) return "No visit with that id is visible to this login.";
          if (!visit.client_id) {
            return "That visit is a walk-in with no client. Link a client first, or save a standalone fiche with client_id.";
          }
          if (!await hasShopPermission(db, visit.location_id, "clients:manage")) {
            return "This login cannot manage client treatment fiches.";
          }

          const existing = await queryOne<ExistingFiche>(
            db.from("client_treatment_fiche").select(
              "id, notes, appointment_id, client_id, client_treatment_fiche_line ( product_id, product_name, specification, quantity, unit, note, sort_order )",
            ).eq("appointment_id", visit.id).maybeSingle(),
          );

          const notes = mode === "append"
            ? mergeNotes(existing?.notes, args.notes)
            : (args.notes?.trim() || null);
          const lines = mode === "append"
            ? mergeLines(existing?.client_treatment_fiche_line ?? [], incomingLines)
            : incomingLines.map((line, index) => toRpcLine(line, index));

          const { data, error } = await db.rpc("save_client_treatment_fiche", {
            p_appointment_id: visit.id,
            p_notes: notes,
            p_lines: lines,
          });
          if (error) return friendlyFicheError(error);
          const fiche = data as { id?: string; notes?: string | null } | null;
          return summarizeSave({
            ficheId: fiche?.id ?? existing?.id ?? visit.id,
            appointmentId: visit.id,
            notes: fiche?.notes ?? notes,
            lineCount: lines.length,
            mode,
          });
        }

        const resolved = await resolveShop(db, args.location_id);
        if (!isShop(resolved)) return shopChoices(resolved.choices);
        if (!await hasShopPermission(db, resolved.id, "clients:manage")) {
          return "This login cannot manage client treatment fiches.";
        }

        const client = await queryOne<ClientRow>(
          db.from("client").select("id, company_id").eq("id", args.client_id!).maybeSingle(),
        );
        if (!client) return "No client with that id is visible to this login.";
        if (client.company_id !== resolved.companyId) {
          return "That client is not in this shop's salon.";
        }

        let existing: ExistingFiche | null = null;
        const ficheId = args.fiche_id ?? newFicheId();
        if (args.fiche_id) {
          existing = await queryOne<ExistingFiche>(
            db.from("client_treatment_fiche").select(
              "id, notes, appointment_id, client_id, client_treatment_fiche_line ( product_id, product_name, specification, quantity, unit, note, sort_order )",
            ).eq("id", args.fiche_id).maybeSingle(),
          );
          if (existing) {
            if (existing.client_id !== client.id) {
              return "That fiche belongs to another client.";
            }
            if (existing.appointment_id) {
              return "That fiche is linked to a visit. Pass appointment_id to update it.";
            }
          }
        }

        const notes = mode === "append"
          ? mergeNotes(existing?.notes, args.notes)
          : (args.notes?.trim() || null);
        const lines = mode === "append"
          ? mergeLines(existing?.client_treatment_fiche_line ?? [], incomingLines)
          : incomingLines.map((line, index) => toRpcLine(line, index));

        const { data, error } = await db.rpc("save_client_fiche_without_visit", {
          p_fiche_id: ficheId,
          p_client_id: client.id,
          p_notes: notes,
          p_lines: lines,
        });
        if (error) return friendlyFicheError(error);
        const fiche = data as { id?: string; notes?: string | null } | null;
        return summarizeSave({
          ficheId: fiche?.id ?? ficheId,
          appointmentId: null,
          notes: fiche?.notes ?? notes,
          lineCount: lines.length,
          mode,
        });
      }),
  );
}
