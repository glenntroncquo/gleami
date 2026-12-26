"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchClientVisits,
  type ClientVisit,
} from "@/lib/api/calendar/queries/fetch-follow-up";

/** The client's booked visits, newest first. */
export function useClientVisits(
  clientId: string | null | undefined,
  companyId: string | null,
) {
  const [visits, setVisits] = useState<ClientVisit[]>([]);
  const latestRequest = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++latestRequest.current;
    if (!clientId || !companyId) {
      setVisits([]);
      return;
    }
    try {
      const next = await fetchClientVisits(clientId, companyId);
      if (request === latestRequest.current) setVisits(next);
    } catch (error) {
      console.error("Error fetching client visits:", error);
    }
  }, [clientId, companyId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { visits, refresh };
}
