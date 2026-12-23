import { parseQuantity } from '@/lib/fiche-draft';
import { describeVisit, type FicheVisit, type VisitRow } from '@/lib/fiche-history';
import { supabase } from '@/lib/supabase';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const live = supabase as any;

export type TreatmentFicheLine = {
  id?: string;
  product_id: string | null;
  product_name: string;
  specification: string | null;
  quantity: number | null;
  unit: string | null;
  note: string | null;
  sort_order: number;
  product?: { product_line: { name: string | null } | null } | null;
};

export type FicheContent = {
  notes: string | null;
  lines: TreatmentFicheLine[];
};

export type TreatmentFicheDraftLine = {
  productId: string | null;
  productName: string;
  specification: string;
  quantity: string;
  unit: string;
  note: string;
};

export type CatalogProductOption = {
  id: string;
  name: string | null;
  kind: string | null;
  product_line: { id: string; name: string | null } | null;
  unit_of_measure: string | null;
};

const FICHE_SELECT = `
  notes,
  client_treatment_fiche_line (
    id, product_id, product_name, specification, quantity, unit, note, sort_order,
    product:product_id ( product_line:product_line_id ( name ) )
  )
`;

type FicheRow = { notes: string | null; client_treatment_fiche_line: TreatmentFicheLine[] | null };

/** Clearing a fiche leaves an empty row behind. */
function hasContent(row: { notes: string | null; client_treatment_fiche_line: unknown[] | null }): boolean {
  return Boolean(row.notes?.trim() || row.client_treatment_fiche_line?.length);
}

function toFiche(row: FicheRow | null | undefined): FicheContent | null {
  if (!row) return null;
  return {
    notes: row.notes,
    lines: [...(row.client_treatment_fiche_line ?? [])].sort((a, b) => a.sort_order - b.sort_order),
  };
}

export async function fetchAppointmentFiche(appointmentId: string): Promise<FicheContent | null> {
  const { data, error } = await live
    .from('client_treatment_fiche')
    .select(FICHE_SELECT)
    .eq('appointment_id', appointmentId)
    .maybeSingle();
  if (error) throw error;
  return toFiche(data as FicheRow | null);
}

export type FicheVisitPage = { visits: FicheVisit[]; hasMore: boolean };

/** A client's visits, newest first. Canceled visits and no-shows are left out: nothing was done. */
export async function fetchClientVisits({
  clientId,
  beforeDay,
  onlyWithFiche = false,
  offset = 0,
  limit,
}: {
  clientId: string;
  /** Only visits before this day (YYYY-MM-DD, salon clock). */
  beforeDay?: string;
  onlyWithFiche?: boolean;
  offset?: number;
  limit: number;
}): Promise<FicheVisitPage> {
  let query = live
    .from('appointment')
    .select(
      `id, start,
      staff:staff_id ( id, first_name, last_name ),
      appointment_segment (
        sequence,
        service:service_id ( id, name, color ),
        service_variant:service_variant_id ( name ),
        staff:staff_id ( id, first_name, last_name )
      ),
      fiche:client_treatment_fiche${onlyWithFiche ? '!inner' : ''} ( ${FICHE_SELECT} )`,
    )
    .eq('client_id', clientId)
    .eq('is_canceled', false)
    .or('status.is.null,status.not.in.(canceled,no_show)');
  if (beforeDay) query = query.lt('start', `${beforeDay}T00:00:00`);
  const { data, error } = await query
    .order('start', { ascending: false })
    .order('id', { ascending: false })
    // One extra row tells whether there is a next page.
    .range(offset, offset + limit);
  if (error) throw error;
  const rows = (data ?? []) as (VisitRow & { fiche: FicheRow | FicheRow[] | null })[];
  return {
    visits: rows
      .slice(0, limit)
      .map((row) => describeVisit(row, toFiche(Array.isArray(row.fiche) ? row.fiche[0] : row.fiche))),
    hasMore: rows.length > limit,
  };
}

/** How many visits before this day have a filled-in fiche. Same visits as fetchClientVisits. */
export async function countEarlierFiches(clientId: string, beforeDay: string): Promise<number> {
  const { data, error } = await live
    .from('appointment')
    .select('id, fiche:client_treatment_fiche!inner ( notes, client_treatment_fiche_line ( id ) )')
    .eq('client_id', clientId)
    .eq('is_canceled', false)
    .or('status.is.null,status.not.in.(canceled,no_show)')
    .lt('start', `${beforeDay}T00:00:00`);
  if (error) throw error;
  type Row = { notes: string | null; client_treatment_fiche_line: { id: string }[] | null };
  return ((data ?? []) as { fiche: Row | Row[] }[]).filter(({ fiche }) => [fiche].flat().some(hasContent)).length;
}

export async function saveTreatmentFiche(input: {
  appointmentId: string;
  notes: string;
  lines: TreatmentFicheDraftLine[];
}): Promise<void> {
  const { error } = await live.rpc('save_client_treatment_fiche', {
    p_appointment_id: input.appointmentId,
    p_notes: input.notes.trim() || null,
    p_lines: input.lines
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
  });
  if (error) throw error;
}

export async function fetchFicheCatalogProducts(companyId: string): Promise<CatalogProductOption[]> {
  const { data, error } = await live
    .from('product')
    .select('id, name, kind, product_line:product_line_id ( id, name ), product_variant ( unit_of_measure, is_default )')
    .eq('company_id', companyId)
    .eq('active', true)
    .in('kind', ['professional', 'both'])
    .order('name');
  if (error) throw error;
  type Row = Omit<CatalogProductOption, 'unit_of_measure'> & {
    product_variant: { unit_of_measure: string | null; is_default: boolean }[];
  };
  return ((data || []) as Row[]).map(({ product_variant: variants, ...product }) => ({
    ...product,
    unit_of_measure: variants.find((variant) => variant.is_default)?.unit_of_measure ?? null,
  }));
}
