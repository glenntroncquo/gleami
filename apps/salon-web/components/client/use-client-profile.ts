"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { fetchClientNotes, type ClientNote } from "@/lib/api/client/client-notes";
import {
  fetchClientHistory,
  mergeClientHistory,
  type ClientHistory,
} from "@/lib/api/client/queries/fetch-client-history";
import {
  fetchClientTotals,
  type ClientTotals,
} from "@/lib/api/client/queries/fetch-client-totals";
import { fetchClientFiches, type ClientFiches } from "@/lib/fiche/queries";

const PAGE_SIZE = 25;

type ClientProfile = {
  clientId: string;
  history: ClientHistory;
  hasMore: boolean;
  pages: number;
  /** Null when they could not be loaded. */
  totals: ClientTotals | null;
  notes: ClientNote[] | null;
  fiches: ClientFiches;
};

export function useClientProfile({
  clientId,
  companyId,
  locationId,
  isOpen,
}: {
  clientId: string | null;
  companyId: string | null;
  locationId: string | null;
  isOpen: boolean;
}) {
  const tFiche = useTranslations("fiche");
  const [profile, setProfile] = useState<ClientProfile | null>(null);
  const [failed, setFailed] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  // Only the latest request may write: sheets are opened and closed quickly.
  const requestRef = useRef(0);

  const load = useCallback(
    async (pages = 1) => {
      if (!clientId || !companyId) return;
      const request = ++requestRef.current;
      setFailed(false);
      setIsLoadingMore(false);

      const optional = <T,>(promise: Promise<T>, onError?: () => void) =>
        promise.catch((error: unknown) => {
          console.error("Error loading part of the client:", error);
          if (request === requestRef.current) onError?.();
          return null;
        });

      try {
        const [result, totals, notes, fiches] = await Promise.all([
          fetchClientHistory(clientId, companyId, locationId, {
            limit: pages * PAGE_SIZE,
          }),
          optional(fetchClientTotals(clientId, locationId)),
          optional(fetchClientNotes(clientId, companyId)),
          optional(fetchClientFiches(clientId), () => toast.error(tFiche("loadFailed"))),
        ]);
        if (request !== requestRef.current) return;
        if (!result.data) throw result.error ?? new Error("Client not found");
        setProfile({
          clientId,
          history: result.data,
          hasMore: result.hasMore,
          pages,
          totals,
          notes,
          fiches: fiches ?? { byAppointment: {}, loose: [] },
        });
      } catch (error) {
        if (request !== requestRef.current) return;
        console.error("Error loading client:", error);
        setFailed(true);
      }
    },
    [clientId, companyId, locationId, tFiche],
  );

  useEffect(() => {
    if (!isOpen) return;
    setProfile(null);
    void load();
    return () => {
      requestRef.current += 1;
    };
  }, [isOpen, load]);

  const pages = profile?.pages ?? 1;

  const reload = useCallback(() => load(pages), [load, pages]);

  const loadMore = useCallback(async () => {
    if (!clientId || !companyId) return;
    const request = ++requestRef.current;
    setIsLoadingMore(true);
    const result = await fetchClientHistory(clientId, companyId, locationId, {
      limit: PAGE_SIZE,
      offset: pages * PAGE_SIZE,
    }).catch(() => null);
    if (request !== requestRef.current) return;
    setIsLoadingMore(false);
    if (!result?.data) {
      toast.error(tFiche("historyFailed"));
      return;
    }
    const { data, hasMore } = result;
    setProfile(
      (current) =>
        current && {
          ...current,
          history: mergeClientHistory(current.history, data),
          hasMore,
          pages: pages + 1,
        },
    );
  }, [clientId, companyId, locationId, pages, tFiche]);

  const setNotes = useCallback((update: (notes: ClientNote[]) => ClientNote[]) => {
    setProfile(
      (current) => current && { ...current, notes: update(current.notes ?? []) },
    );
  }, []);

  return {
    // The parent can already point at the next client while the last one is still here.
    profile: profile?.clientId === clientId ? profile : null,
    failed,
    isLoadingMore,
    reload,
    loadMore,
    setNotes,
  };
}
