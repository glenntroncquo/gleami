import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, format } from "date-fns";

import { recordBackbarUsage, undoBackbarUsage } from "@/lib/inventory";
import { withLocationId } from "@/lib/location";
import { createClient } from "@/lib/supabase/client";
import { callUntypedRpc } from "@/lib/supabase/untyped-rpc";
import {
  parseQuantity,
  type FicheCatalogProduct,
  type FicheContent,
  type FicheContentLine,
  type FicheDraftLine,
} from "./draft";
import {
  describeLooseFiche,
  describeVisit,
  isFicheEmpty,
  mergeVisitPage,
  visitDay,
  type FicheVisit,
  type VisitRow,
} from "./history";
import type { FicheVisitPage, OpenVisit } from "./session";

/** The generated Database types do not list the fiche and inventory tables yet. */
function untypedClient() {
  return createClient() as unknown as SupabaseClient;
}

const FICHE_SELECT = `
  notes,
  client_treatment_fiche_line (
    id, product_id, product_name, specification, quantity, unit, note, sort_order,
    product:product_id ( product_line:product_line_id ( name ) )
  )
`;

const VISIT_SELECT = `
  id, start,
  staff:staff_id ( first_name, last_name ),
  appointment_segment (
    sequence,
    service:service_id ( name, color ),
    service_variant:service_variant_id ( name ),
    staff:staff_id ( first_name, last_name )
  )
`;

/** Canceled visits and no-shows are left out: nothing was done. */
const TOOK_PLACE = "status.is.null,status.not.in.(canceled,no_show)";

type FicheRow = {
  notes: string | null;
  client_treatment_fiche_line: FicheContentLine[] | null;
};

type Embedded<T> = T | T[] | null;

function one<T>(value: Embedded<T>): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function toFiche(row: FicheRow | null): FicheContent | null {
  if (!row) return null;
  return {
    notes: row.notes,
    lines: [...(row.client_treatment_fiche_line ?? [])].sort(
      (a, b) => a.sort_order - b.sort_order,
    ),
  };
}

export async function fetchFicheVisit(appointmentId: string): Promise<OpenVisit> {
  const { data, error } = await untypedClient()
    .from("appointment")
    .select(
      `${VISIT_SELECT}, client_id, company_id, location_id,
      fiche:client_treatment_fiche ( ${FICHE_SELECT} )`,
    )
    .eq("id", appointmentId)
    .single();
  if (error) throw new Error(error.message);
  const row = data as unknown as VisitRow & {
    client_id: string | null;
    company_id: string;
    location_id: string | null;
    fiche: Embedded<FicheRow>;
  };
  return {
    ...describeVisit(row, toFiche(one(row.fiche))),
    clientId: row.client_id,
    companyId: row.company_id,
    locationId: row.location_id,
  };
}

type LooseFicheRow = FicheRow & { id: string; created_at: string };

function toLooseFiche(row: LooseFicheRow): FicheVisit {
  // Visits are salon wall clock, so a fiche without one is put on the same clock.
  const start = format(new Date(row.created_at), "yyyy-MM-dd'T'HH:mm:ss");
  return describeLooseFiche(row.id, start, toFiche(row));
}

/** The client's filled-in fiches without a visit, newest first. */
async function fetchLooseFiches(clientId: string): Promise<FicheVisit[]> {
  const { data, error } = await untypedClient()
    .from("client_treatment_fiche")
    .select(`id, created_at, ${FICHE_SELECT}`)
    .eq("client_id", clientId)
    .is("appointment_id", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data as unknown as LooseFicheRow[]).map(toLooseFiche).filter((item) => item.fiche);
}

/** Those written up to and including the day of the visit, without the open one. */
async function fetchEarlierLooseFiches(visit: OpenVisit): Promise<FicheVisit[]> {
  if (!visit.clientId) return [];
  const nextDay = format(addDays(new Date(`${visitDay(visit)}T12:00:00`), 1), "yyyy-MM-dd");
  return (await fetchLooseFiches(visit.clientId)).filter(
    (item) => item.id !== visit.id && item.start < nextDay,
  );
}

/** A fiche without a visit. One that is not saved yet opens empty, dated now. */
export async function fetchLooseFiche(target: {
  ficheId: string;
  clientId: string;
  companyId: string;
  locationId: string | null;
}): Promise<OpenVisit> {
  const { ficheId, ...owner } = target;
  const { data, error } = await untypedClient()
    .from("client_treatment_fiche")
    .select(`id, created_at, ${FICHE_SELECT}`)
    .eq("id", ficheId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = (data as unknown as LooseFicheRow | null) ?? {
    id: ficheId,
    created_at: new Date().toISOString(),
    notes: null,
    client_treatment_fiche_line: [],
  };
  return { ...toLooseFiche(row), ...owner };
}

/** Earlier visits at the visit's own location and fiches without a visit, newest first. */
export async function fetchEarlierVisits(
  visit: OpenVisit,
  { offset, limit }: { offset: number; limit: number },
): Promise<FicheVisitPage> {
  if (!visit.clientId) return { visits: [], hasMore: false };
  const query = untypedClient()
    .from("appointment")
    .select(`${VISIT_SELECT}, fiche:client_treatment_fiche ( ${FICHE_SELECT} )`)
    .eq("client_id", visit.clientId)
    .eq("is_canceled", false)
    .or(TOOK_PLACE)
    .lt("start", `${visitDay(visit)}T00:00:00`);
  const { data, error } = await withLocationId(query, visit.locationId)
    .order("start", { ascending: false })
    .order("id", { ascending: false })
    // From the start, because fiches without a visit shift the pages.
    // One extra row tells whether there is a next page.
    .range(0, offset + limit);
  if (error) throw new Error(error.message);
  const rows = data as unknown as (VisitRow & { fiche: Embedded<FicheRow> })[];
  return mergeVisitPage(
    rows.map((row) => describeVisit(row, toFiche(one(row.fiche)))),
    await fetchEarlierLooseFiches(visit),
    { offset, limit },
  );
}

/** How many filled-in fiches fetchEarlierVisits would list. */
export async function countEarlierFiches(visit: OpenVisit): Promise<number> {
  if (!visit.clientId) return 0;
  const query = untypedClient()
    .from("appointment")
    .select(
      "id, fiche:client_treatment_fiche!inner ( notes, lines:client_treatment_fiche_line ( id ) )",
    )
    .eq("client_id", visit.clientId)
    .eq("is_canceled", false)
    .or(TOOK_PLACE)
    .lt("start", `${visitDay(visit)}T00:00:00`);
  const { data, error } = await withLocationId(query, visit.locationId);
  if (error) throw new Error(error.message);
  type Row = { fiche: Embedded<{ notes: string | null; lines: unknown[] }> };
  const onVisits = (data as Row[]).filter((row) => {
    const fiche = one(row.fiche);
    return fiche && !isFicheEmpty(fiche);
  }).length;
  return onVisits + (await fetchEarlierLooseFiches(visit)).length;
}

export type ClientFiches = {
  byAppointment: Record<string, FicheContent>;
  /** Without a visit, newest first. */
  loose: FicheVisit[];
};

/** Every filled-in fiche of a client. */
export async function fetchClientFiches(clientId: string): Promise<ClientFiches> {
  const [visits, loose] = await Promise.all([
    untypedClient()
      .from("client_treatment_fiche")
      .select(`appointment_id, ${FICHE_SELECT}`)
      .eq("client_id", clientId)
      .not("appointment_id", "is", null),
    fetchLooseFiches(clientId),
  ]);
  if (visits.error) throw new Error(visits.error.message);
  const byAppointment: ClientFiches["byAppointment"] = {};
  for (const row of visits.data as unknown as (FicheRow & { appointment_id: string })[]) {
    const fiche = toFiche(row);
    if (fiche && !isFicheEmpty(fiche)) byAppointment[row.appointment_id] = fiche;
  }
  return { byAppointment, loose };
}

type FicheDraft = { notes: string; lines: FicheDraftLine[] };

function draftArgs(draft: FicheDraft) {
  return {
    p_notes: draft.notes.trim() || null,
    p_lines: draft.lines
      // A deleted product leaves a line with only its name.
      .filter((line) => Boolean(line.productId || line.productName.trim()))
      .map((line, index) => ({
        product_id: line.productId,
        product_name: line.productName.trim(),
        specification: line.specification.trim() || null,
        quantity: parseQuantity(line.quantity),
        unit: line.unit.trim() || null,
        note: line.note.trim() || null,
        sort_order: index,
      })),
  };
}

export async function saveFiche(appointmentId: string, draft: FicheDraft): Promise<void> {
  const { error } = await callUntypedRpc(createClient(), "save_client_treatment_fiche", {
    p_appointment_id: appointmentId,
    ...draftArgs(draft),
  });
  if (error) throw new Error(error.message);
}

export async function saveLooseFiche(
  target: { ficheId: string; clientId: string },
  draft: FicheDraft,
): Promise<void> {
  const { error } = await callUntypedRpc(createClient(), "save_client_fiche_without_visit", {
    p_fiche_id: target.ficheId,
    p_client_id: target.clientId,
    ...draftArgs(draft),
  });
  if (error) throw new Error(error.message);
}

export async function fetchFicheCatalog(companyId: string): Promise<FicheCatalogProduct[]> {
  const { data, error } = await untypedClient()
    .from("product")
    .select(
      `id, name, product_line:product_line_id ( id, name ),
      product_variant ( unit_of_measure, is_default )`,
    )
    .eq("company_id", companyId)
    .eq("active", true)
    .in("kind", ["professional", "both"])
    .order("name");
  if (error) throw new Error(error.message);
  type Row = Omit<FicheCatalogProduct, "unit_of_measure"> & {
    product_variant: { unit_of_measure: string | null; is_default: boolean }[];
  };
  return (data as unknown as Row[]).map(({ product_variant: variants, ...product }) => ({
    ...product,
    unit_of_measure:
      variants.find((variant) => variant.is_default)?.unit_of_measure ?? null,
  }));
}

export type Bottle = {
  variantId: string;
  /** Null when this product's stock is not tracked. */
  onHand: number | null;
  /** The bottle opened during the visit, if any. */
  usageId: string | null;
};

export async function fetchBottle(input: {
  productId: string;
  locationId: string;
  appointmentId: string;
}): Promise<Bottle | null> {
  const db = untypedClient();
  const { data: variantRow, error: variantError } = await db
    .from("product_variant")
    .select("id, track_inventory")
    .eq("product_id", input.productId)
    .eq("is_default", true)
    .maybeSingle();
  if (variantError) throw new Error(variantError.message);
  const variant = variantRow as { id: string; track_inventory: boolean } | null;
  if (!variant) return null;

  const [level, usage] = await Promise.all([
    db
      .from("inventory_level")
      .select("on_hand")
      .eq("variant_id", variant.id)
      .eq("location_id", input.locationId)
      .maybeSingle(),
    db
      .from("backbar_usage")
      .select("id")
      .eq("appointment_id", input.appointmentId)
      .eq("variant_id", variant.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const error = level.error ?? usage.error;
  if (error) throw new Error(error.message);
  const onHand = Number((level.data as { on_hand: number } | null)?.on_hand ?? 0);
  return {
    variantId: variant.id,
    onHand: variant.track_inventory ? onHand : null,
    usageId: (usage.data as { id: string } | null)?.id ?? null,
  };
}

/** Takes one bottle out of stock, or puts the opened one back. */
export async function toggleBottle(
  bottle: Bottle,
  visit: { locationId: string; appointmentId: string },
): Promise<Bottle> {
  if (bottle.usageId) {
    await undoBackbarUsage(bottle.usageId);
  }
  const usageId = bottle.usageId
    ? null
    : await recordBackbarUsage({ ...visit, variantId: bottle.variantId, quantity: 1 });
  return {
    ...bottle,
    onHand: bottle.onHand === null ? null : bottle.onHand + (usageId ? -1 : 1),
    usageId,
  };
}
