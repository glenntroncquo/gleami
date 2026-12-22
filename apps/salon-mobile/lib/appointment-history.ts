/** Salon wall-clock history: newest date first, earliest start within each day. */
export function compareAppointmentHistory(a: { start: string }, b: { start: string }): number {
  const dateOrder = b.start.slice(0, 10).localeCompare(a.start.slice(0, 10));
  return dateOrder || a.start.slice(11).localeCompare(b.start.slice(11));
}

/**
 * A client's other visits that the fiche history leaves out: on the same day as
 * the open visit, today, or still to come. Soonest first.
 */
export function otherAppointments<T extends { id: string; start: string }>(
  appointments: T[],
  open: { id: string; start: string },
  today: string,
): T[] {
  return appointments
    .filter(({ id, start }) => {
      const day = start.slice(0, 10);
      return id !== open.id && (day >= today || day === open.start.slice(0, 10));
    })
    .sort((a, b) => a.start.localeCompare(b.start));
}
