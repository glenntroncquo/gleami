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
};

export type TreatmentFiche = {
  id: string;
  company_id: string;
  client_id: string;
  appointment_id: string;
  staff_id: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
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
};

async function attachLines(fiches: Array<Record<string, unknown>>): Promise<TreatmentFiche[]> {
  if (fiches.length === 0) return [];
  const { data: lines, error } = await live
    .from('client_treatment_fiche_line')
    .select('id, fiche_id, product_id, product_name, specification, quantity, unit, note, sort_order')
    .in('fiche_id', fiches.map((fiche) => String(fiche.id)))
    .order('sort_order', { ascending: true });
  if (error) throw error;

  const linesByFiche = new Map<string, TreatmentFicheLine[]>();
  for (const line of (lines || []) as Array<TreatmentFicheLine & { fiche_id: string }>) {
    const list = linesByFiche.get(line.fiche_id) ?? [];
    list.push(line);
    linesByFiche.set(line.fiche_id, list);
  }

  return fiches.map((fiche) => ({
    id: String(fiche.id),
    company_id: String(fiche.company_id),
    client_id: String(fiche.client_id),
    appointment_id: String(fiche.appointment_id),
    staff_id: (fiche.staff_id as string | null) ?? null,
    notes: (fiche.notes as string | null) ?? null,
    created_at: String(fiche.created_at),
    updated_at: String(fiche.updated_at),
    lines: linesByFiche.get(String(fiche.id)) ?? [],
  }));
}

export async function fetchAppointmentFiche(appointmentId: string): Promise<TreatmentFiche | null> {
  const { data, error } = await live
    .from('client_treatment_fiche')
    .select('id, company_id, client_id, appointment_id, staff_id, notes, created_at, updated_at')
    .eq('appointment_id', appointmentId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [fiche] = await attachLines([data as Record<string, unknown>]);
  return fiche ?? null;
}

export async function fetchClientFiches(clientId: string): Promise<TreatmentFiche[]> {
  const { data, error } = await live
    .from('client_treatment_fiche')
    .select('id, company_id, client_id, appointment_id, staff_id, notes, created_at, updated_at')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return attachLines((data || []) as Array<Record<string, unknown>>);
}

export async function fetchPreviousClientFiche(
  clientId: string,
  appointmentId: string,
): Promise<TreatmentFiche | null> {
  const fiches = await fetchClientFiches(clientId);
  return fiches.find((fiche) => fiche.appointment_id !== appointmentId) ?? null;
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
      .filter((line) => Boolean(line.productId))
      .map((line, index) => ({
        product_id: line.productId,
        product_name: line.productName.trim(),
        specification: line.specification.trim() || null,
        quantity: line.quantity.trim() ? Number(line.quantity.replace(',', '.')) : null,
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
    .select('id, name, kind')
    .eq('company_id', companyId)
    .eq('active', true)
    .in('kind', ['professional', 'both'])
    .order('name');
  if (error) throw error;
  return (data || []) as CatalogProductOption[];
}

export function emptyFicheLine(): TreatmentFicheDraftLine {
  return {
    productId: null,
    productName: '',
    specification: '',
    quantity: '',
    unit: '',
    note: '',
  };
}

export function draftLinesFromFiche(fiche: TreatmentFiche | null): TreatmentFicheDraftLine[] {
  if (!fiche || fiche.lines.length === 0) return [emptyFicheLine()];
  return fiche.lines.map((line) => ({
    productId: line.product_id,
    productName: line.product_name,
    specification: line.specification ?? '',
    quantity: line.quantity == null ? '' : String(line.quantity),
    unit: line.unit ?? '',
    note: line.note ?? '',
  }));
}
