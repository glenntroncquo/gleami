import { addDays } from "date-fns";

import {
  useFreeSlots,
  type FreeSlotSearch,
} from "@/components/appointment/use-free-slots";
import { firstFreeMoment } from "@/lib/api/calendar/follow-up";

const WINDOW_DAYS = 31;

/** The first free time from the given day on; no moment when there is none. */
export function useFirstFreeMoment(search: FreeSlotSearch & { from: Date }) {
  const soon = useFreeSlots({ ...search, days: WINDOW_DAYS });
  const soonest = firstFreeMoment(soon.slots);
  // Only looks further once the first weeks turn out to be full.
  const isSoonFull =
    soon.canSearch && !soon.isLoading && !soon.hasFailed && !soonest;
  const later = useFreeSlots({
    ...search,
    from: addDays(search.from, WINDOW_DAYS),
    days: WINDOW_DAYS,
    treatments: isSoonFull ? search.treatments : [],
  });
  return {
    moment: soonest ?? firstFreeMoment(later.slots),
    isLoading: soon.isLoading || later.isLoading,
  };
}
