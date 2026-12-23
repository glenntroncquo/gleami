import { COLOR_MAP, mapServiceColorToEventColor } from "../service-colors";
import {
  draftLinesFromFiche,
  sameProduct,
  type FicheContent,
  type FicheDraftLine,
} from "./draft";

type Person = { first_name: string | null; last_name: string | null };

export type VisitRow = {
  id: string;
  /** Salon wall clock. */
  start: string;
  staff?: Person | null;
  appointment_segment?:
    | {
        sequence: number;
        service: { name: string | null; color: string | null } | null;
        service_variant: { name: string | null } | null;
        staff?: Person | null;
      }[]
    | null;
};

export type FicheVisit = {
  id: string;
  /** Null for a fiche that was written down without a visit. */
  appointmentId: string | null;
  /** Salon wall clock. */
  start: string;
  treatments: string[];
  /** Color of the first treatment, as in the calendar. */
  color: string;
  staff: string[];
  /** Null when nothing was written down for this visit. */
  fiche: FicheContent | null;
};

const unique = (values: string[]) => [...new Set(values.filter(Boolean))];

export function visitDay(visit: Pick<FicheVisit, "start">): string {
  return visit.start.slice(0, 10);
}

/** Clearing a fiche leaves an empty row behind. */
export function isFicheEmpty(fiche: { notes: string | null; lines: unknown[] }): boolean {
  return fiche.lines.length === 0 && !fiche.notes?.trim();
}

export function describeVisit(
  row: VisitRow,
  fiche: FicheContent | null = null,
): FicheVisit {
  const segments = [...(row.appointment_segment ?? [])].sort(
    (a, b) => a.sequence - b.sequence,
  );
  const people = segments.flatMap((segment) => (segment.staff ? [segment.staff] : []));
  if (people.length === 0 && row.staff) people.push(row.staff);
  const firstService = segments.find((segment) => segment.service)?.service;
  return {
    id: row.id,
    appointmentId: row.id,
    start: row.start,
    treatments: unique(
      segments.map((segment) =>
        unique([
          segment.service?.name?.trim() ?? "",
          segment.service_variant?.name?.trim() ?? "",
        ]).join(" · "),
      ),
    ),
    color:
      COLOR_MAP[
        mapServiceColorToEventColor(
          firstService?.color ?? null,
          firstService?.name ?? undefined,
        )
      ],
    staff: unique(
      people.map((person) => (person.first_name ?? person.last_name ?? "").trim()),
    ),
    fiche: fiche && !isFicheEmpty(fiche) ? fiche : null,
  };
}

/** A fiche on its own, dated by when it was written. */
export function describeLooseFiche(
  id: string,
  start: string,
  fiche: FicheContent | null,
): FicheVisit {
  return {
    id,
    appointmentId: null,
    start,
    treatments: [],
    color: "var(--border)",
    staff: [],
    fiche: fiche && !isFicheEmpty(fiche) ? fiche : null,
  };
}

/** One page of two lists that are each newest first, as if they were one list. */
export function mergeVisitPage(
  visits: FicheVisit[],
  loose: FicheVisit[],
  { offset, limit }: { offset: number; limit: number },
): { visits: FicheVisit[]; hasMore: boolean } {
  const merged = [...visits, ...loose].sort((a, b) => b.start.localeCompare(a.start));
  return {
    visits: merged.slice(offset, offset + limit),
    hasMore: merged.length > offset + limit,
  };
}

export type VisitAge = {
  unit: "today" | "yesterday" | "days" | "weeks" | "months" | "years";
  count: number;
};

/** How long ago a visit was, from two YYYY-MM-DD keys. Null for a visit still to come. */
export function visitAge(day: string, today: string): VisitAge | null {
  const days = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000,
  );
  if (!(days >= 0)) return null;
  if (days === 0) return { unit: "today", count: 0 };
  if (days === 1) return { unit: "yesterday", count: 1 };
  if (days < 14) return { unit: "days", count: days };
  // Regrowth is judged in weeks, so stay in weeks for a full season.
  if (days <= 84) return { unit: "weeks", count: Math.floor(days / 7) };
  if (days < 730) return { unit: "months", count: Math.round(days / 30.44) };
  return { unit: "years", count: Math.round(days / 365.25) };
}

/**
 * The latest earlier use of a line's product. When a visit used it more than
 * once, the position among the product's own lines picks the matching one.
 */
export function lastUseOfLine(
  visits: FicheVisit[],
  lines: (FicheDraftLine & { key: string })[],
  key: string,
): { visit: FicheVisit; line: FicheDraftLine } | null {
  const current = lines.find((line) => line.key === key);
  if (!current) return null;
  const position = lines
    .filter((line) => sameProduct(line, current))
    .findIndex((line) => line.key === key);
  for (const visit of visits) {
    const uses = draftLinesFromFiche(visit.fiche).filter((line) =>
      sameProduct(line, current),
    );
    if (uses.length > 0) return uses[position] ? { visit, line: uses[position] } : null;
  }
  return null;
}
