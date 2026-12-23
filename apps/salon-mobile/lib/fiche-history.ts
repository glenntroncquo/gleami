import type { FicheContent, TreatmentFicheDraftLine } from '@/lib/api/treatment-fiche';
import { draftLinesFromFiche, sameProduct, type FicheLine } from '@/lib/fiche-draft';
import { COLOR_MAP, mapTreatmentColorToEventColor } from '@/lib/treatment-colors';

type Named = { id: string; name: string | null };
type Person = { id: string; first_name: string | null; last_name: string | null };

export type VisitRow = {
  id: string;
  start: string;
  staff?: Person | null;
  appointment_segment?:
    | {
        sequence: number;
        service: (Named & { color: string | null }) | null;
        service_variant: { name: string | null } | null;
        staff?: Person | null;
      }[]
    | null;
};

export type FicheVisit = {
  appointmentId: string;
  /** Salon wall clock. */
  start: string;
  treatments: string[];
  /** Color of the first treatment, as in the calendar and the appointment history. */
  color: string;
  staff: string[];
  /** Null when nothing was written down for this visit. */
  fiche: FicheContent | null;
};

const unique = (values: string[]) => [...new Set(values.filter(Boolean))];

export function isFicheEmpty(fiche: FicheContent): boolean {
  return fiche.lines.length === 0 && !fiche.notes?.trim();
}

export function describeVisit(row: VisitRow, fiche: FicheContent | null = null): FicheVisit {
  const segments = [...(row.appointment_segment ?? [])].sort((a, b) => a.sequence - b.sequence);
  const people = segments.flatMap((segment) => (segment.staff ? [segment.staff] : []));
  if (people.length === 0 && row.staff) people.push(row.staff);
  const firstService = segments.find((segment) => segment.service)?.service;
  return {
    appointmentId: row.id,
    start: row.start,
    treatments: unique(
      segments.map((segment) =>
        unique([segment.service?.name?.trim() ?? '', segment.service_variant?.name?.trim() ?? '']).join(' · '),
      ),
    ),
    color: COLOR_MAP[mapTreatmentColorToEventColor(firstService?.color ?? null, firstService?.name ?? undefined)],
    staff: unique(people.map((person) => (person.first_name ?? person.last_name ?? '').trim())),
    fiche: fiche && !isFicheEmpty(fiche) ? fiche : null,
  };
}

export type VisitAge =
  | { unit: 'today' | 'yesterday' }
  | { unit: 'days' | 'weeks' | 'months' | 'years'; count: number };

/** How long ago a visit was, from two YYYY-MM-DD keys. Null for a visit still to come. */
export function visitAge(visitDay: string, today: string): VisitAge | null {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${visitDay}T00:00:00Z`)) / 86_400_000);
  if (!(days >= 0)) return null;
  if (days === 0) return { unit: 'today' };
  if (days === 1) return { unit: 'yesterday' };
  if (days < 14) return { unit: 'days', count: days };
  // Regrowth is judged in weeks, so stay in weeks for a full season.
  if (days <= 84) return { unit: 'weeks', count: Math.floor(days / 7) };
  if (days < 730) return { unit: 'months', count: Math.round(days / 30.44) };
  return { unit: 'years', count: Math.round(days / 365.25) };
}

/**
 * The latest earlier use of a line's product. When a visit used it more than
 * once, the position among the product's own lines picks the matching one.
 */
export function lastUseOfLine(
  visits: FicheVisit[],
  lines: FicheLine[],
  key: string,
): { visit: FicheVisit; line: TreatmentFicheDraftLine } | null {
  const current = lines.find((line) => line.key === key);
  if (!current) return null;
  const position = lines.filter((line) => sameProduct(line, current)).findIndex((line) => line.key === key);
  for (const visit of visits) {
    const uses = draftLinesFromFiche(visit.fiche).filter((line) => sameProduct(line, current));
    if (uses.length > 0) return uses[position] ? { visit, line: uses[position] } : null;
  }
  return null;
}
