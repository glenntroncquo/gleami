import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";

import type { FreeSlots } from "@/lib/api/calendar/follow-up";
import { fetchFreeSlots } from "@/lib/api/calendar/queries/fetch-follow-up";

type Treatment = {
  serviceId: string;
  serviceVariantId: string;
  staffId: string;
  minutes: number;
};

export type FreeSlotSearch = {
  companyId: string | null;
  locationId: string | null;
  treatments: Treatment[];
};

/** Free start times in a range of days for treatments back to back; nothing until each has staff. */
export function useFreeSlots({
  companyId,
  locationId,
  from,
  days = 7,
  treatments,
}: FreeSlotSearch & {
  from: Date;
  /** At most 31, the most the availability function answers. */
  days?: number;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ request: string; slots: FreeSlots | null } | null>(
    null,
  );

  const canSearch =
    Boolean(companyId) &&
    treatments.length > 0 &&
    treatments.every((treatment) => treatment.staffId);
  const request = canSearch
    ? JSON.stringify({
        companyId,
        locationId,
        from: format(from, "yyyy-MM-dd"),
        days,
        services: treatments,
        attempt,
      })
    : null;

  useEffect(() => {
    if (!request) return;
    let isStale = false;
    const search = JSON.parse(request);
    fetchFreeSlots({ ...search, from: parseISO(search.from) })
      .catch((error) => {
        console.error("Error fetching free slots:", error);
        return null;
      })
      .then((slots) => {
        if (!isStale) setResult({ request, slots });
      });
    return () => {
      isStale = true;
    };
  }, [request]);

  const current = request && result?.request === request ? result : null;
  return {
    canSearch,
    slots: current?.slots ?? {},
    isLoading: Boolean(request) && !current,
    hasFailed: Boolean(current && !current.slots),
    retry: () => setAttempt((value) => value + 1),
  };
}
