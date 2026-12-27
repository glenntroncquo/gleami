import type { DbError } from "../db.ts";

export type FicheLineInput = {
  product_name?: string;
  product_id?: string;
  specification?: string;
  quantity?: number;
  unit?: string;
  note?: string;
};

export type ExistingFicheLine = {
  product_id: string | null;
  product_name: string;
  specification: string | null;
  quantity: number | null;
  unit: string | null;
  note: string | null;
  sort_order: number;
};

export type RpcFicheLine = {
  product_id: string | null;
  product_name: string;
  specification: string | null;
  quantity: number | null;
  unit: string | null;
  note: string | null;
  sort_order: number;
};

export function toRpcLine(line: FicheLineInput, sortOrder: number): RpcFicheLine {
  return {
    product_id: line.product_id ?? null,
    product_name: (line.product_name ?? "").trim(),
    specification: line.specification?.trim() || null,
    quantity: line.quantity ?? null,
    unit: line.unit?.trim() || null,
    note: line.note?.trim() || null,
    sort_order: sortOrder,
  };
}

export function mergeNotes(existing: string | null | undefined, incoming: string | undefined): string | null {
  const prior = (existing ?? "").trim();
  if (incoming === undefined) return prior || null;
  const next = incoming.trim();
  if (!next) return prior || null;
  if (!prior) return next;
  if (prior.includes(next)) return prior;
  return `${prior}\n${next}`;
}

export function mergeLines(
  existing: ExistingFicheLine[],
  incoming: FicheLineInput[] | undefined,
): RpcFicheLine[] {
  const kept = existing
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((line, index) =>
      toRpcLine({
        product_id: line.product_id ?? undefined,
        product_name: line.product_name,
        specification: line.specification ?? undefined,
        quantity: line.quantity ?? undefined,
        unit: line.unit ?? undefined,
        note: line.note ?? undefined,
      }, index)
    );
  if (!incoming?.length) return kept;
  return [
    ...kept,
    ...incoming.map((line, index) => toRpcLine(line, kept.length + index)),
  ];
}

export function friendlyFicheError(error: DbError): string {
  const message = error.message || "";
  const code = error.code || "";
  if (code === "23514" || /treatment fiche needs a client/i.test(message)) {
    return "That visit is a walk-in with no client. Link a client first, or save a standalone fiche with client_id.";
  }
  if (code === "42501" || /not allowed/i.test(message)) {
    return "This login cannot manage client treatment fiches.";
  }
  if (code === "P0002" || /appointment not found/i.test(message)) {
    return "No visit with that id is visible to this login.";
  }
  return message || "Could not save the treatment fiche.";
}

export function newFicheId(): string {
  return crypto.randomUUID();
}
