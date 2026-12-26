import { clashes, type BusyTime } from "@/lib/api/calendar/follow-up";
import {
  bookableStaff,
  eligibleStaffFor,
  type StaffServiceLink,
  type StaffServiceVariantLink,
} from "@/lib/api/calendar/staff-eligibility";
import { visitMinutes, type VisitLength } from "@/lib/api/calendar/visit-length";

export type FollowUpLine = {
  key: string;
  service: {
    id: string;
    name: string;
    service_variant: FollowUpLine["variant"][];
  };
  variant: { id: string; name: string; price: number; duration_in_minutes: number };
  staffId: string;
};

/** What can be booked, and who can do it. */
export type VisitCatalog = {
  services: FollowUpLine["service"][];
  staffList: Array<{
    id: string;
    first_name: string | null;
    last_name: string | null;
    image_path: string | null;
    status: string | null;
  }>;
  serviceLinks: StaffServiceLink[];
  variantLinks: StaffServiceVariantLink[];
};

export function staffForLine(catalog: VisitCatalog, serviceId: string, variantId: string) {
  return eligibleStaffFor(
    bookableStaff(catalog.staffList),
    serviceId,
    variantId,
    catalog.serviceLinks,
    catalog.variantLinks,
  );
}

/** Staff who can do every treatment. */
export function staffForLines(catalog: VisitCatalog, lines: FollowUpLine[]) {
  const eligible = lines.map((line) =>
    staffForLine(catalog, line.service.id, line.variant.id),
  );
  return bookableStaff(catalog.staffList).filter((staff) =>
    eligible.every((list) => list.some((item) => item.id === staff.id)),
  );
}

/** An appointment in the making, carried from its form to the calendar and back. */
export type FollowUpDraft = {
  /** What and for whom, shown while placing. */
  title: string;
  lines: FollowUpLine[];
  catalog: VisitCatalog;
  /** "yyyy-MM-dd" */
  day: string;
  /** "HH:mm", once chosen. */
  time: string | null;
  /** Set when staff chose the end time themselves. */
  length: VisitLength | null;
  /** Days before this "yyyy-MM-dd" cannot be chosen. */
  firstDay?: string;
};

/** `staffId` is whose column was clicked, null when that was nobody's in particular. */
export type PickInCalendarDone = (draft: FollowUpDraft, staffId: string | null) => void;

/** The treatments as `visit-length` takes them. */
export function treatmentsOf(lines: FollowUpLine[]) {
  return lines.map((line) => ({
    variantId: line.variant.id,
    minutes: line.variant.duration_in_minutes,
  }));
}

export function draftMinutes(lines: FollowUpLine[], length: VisitLength | null): number {
  return visitMinutes(treatmentsOf(lines), length);
}

/**
 * The treatments when placed in a staff member's column. Someone already on the
 * visit keeps the split as it is; anyone else takes over all of it. Null when
 * they cannot do every treatment.
 */
export function linesForStaff(
  lines: FollowUpLine[],
  staffId: string | null,
  staffIds: string[],
): FollowUpLine[] | null {
  if (!staffId || lines.some((line) => line.staffId === staffId)) return lines;
  if (!staffIds.includes(staffId)) return null;
  return lines.map((line) => ({ ...line, staffId }));
}

/** Minutes since midnight of the quarter under the pointer. */
export function quarterAt(
  offsetY: number,
  hourHeight: number,
  startHour: number,
  endHour: number,
): number {
  const quarter = Math.floor((offsetY / hourHeight) * 4);
  const last = (endHour - startHour) * 4 - 1;
  return startHour * 60 + Math.min(last, Math.max(0, quarter)) * 15;
}

export function overlapsBooked(
  start: Date,
  lines: FollowUpLine[],
  length: VisitLength | null,
  events: Array<{ start: Date; end: Date; staff?: { id: string } }>,
): boolean {
  const busy: BusyTime[] = events.flatMap((event) =>
    event.staff
      ? [
          {
            staffId: event.staff.id,
            start: new Date(event.start),
            end: new Date(event.end),
          },
        ]
      : [],
  );
  const extra = draftMinutes(lines, length) - draftMinutes(lines, null);
  return clashes(
    start,
    lines.map((line, index) => ({
      staffId: line.staffId,
      minutes: line.variant.duration_in_minutes + (index === lines.length - 1 ? extra : 0),
    })),
    busy,
  );
}
