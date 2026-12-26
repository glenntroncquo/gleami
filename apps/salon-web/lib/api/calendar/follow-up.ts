import { addDays, format } from "date-fns";

/** Free start times per day ("yyyy-MM-dd" to sorted "HH:mm"), in salon time. */
export type FreeSlots = Record<string, string[]>;

export function weekDays(weekStart: Date): Array<{ date: Date; key: string }> {
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(weekStart, index);
    return { date, key: format(date, "yyyy-MM-dd") };
  });
}

/** The earliest free time, or null when there is none. */
export function firstFreeMoment(
  slots: FreeSlots,
): { day: string; time: string } | null {
  const day = Object.keys(slots)
    .sort()
    .find((key) => slots[key].length > 0);
  return day ? { day, time: slots[day][0] } : null;
}

export type AvailabilityDates = Record<
  string,
  { staff?: Record<string, { slots?: Array<{ start_time: string; available_start: string }> }> }
>;

export type BusyTime = { staffId: string; start: Date; end: Date };

/** Whether the treatments, back to back from `start`, run into existing work. */
export function clashes(
  start: Date,
  treatments: Array<{ staffId: string; minutes: number }>,
  busy: BusyTime[],
): boolean {
  let from = start.getTime();
  return treatments.some(({ staffId, minutes }) => {
    const begin = from;
    from += minutes * 60_000;
    return busy.some(
      (item) =>
        item.staffId === staffId &&
        item.start.getTime() < from &&
        item.end.getTime() > begin,
    );
  });
}

/**
 * The availability function skips visits that may overlap, which is every visit
 * staff book themselves, so those are taken out here.
 */
export function freeSlotsFromAvailability(
  dates: AvailabilityDates | null | undefined,
  treatments: Array<{ staffId: string; minutes: number }>,
  busy: BusyTime[],
): FreeSlots {
  return Object.fromEntries(
    Object.entries(dates ?? {}).map(([day, { staff }]) => [
      day,
      [
        ...new Set(
          Object.values(staff ?? {}).flatMap((group) =>
            (group.slots ?? [])
              .filter((slot) => !clashes(new Date(slot.available_start), treatments, busy))
              .map((slot) => slot.start_time),
          ),
        ),
      ].sort(),
    ]),
  );
}
