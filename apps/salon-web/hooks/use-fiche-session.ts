import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  countEarlierFiches,
  fetchEarlierVisits,
  fetchFicheCatalog,
  fetchFicheVisit,
  saveFiche,
} from "@/lib/fiche/queries";
import {
  createFicheSession,
  EMPTY_FICHE,
  type FicheSession,
  type FicheSnapshot,
} from "@/lib/fiche/session";

type Entry = { session: FicheSession; users: number };

/** Reopening a visit while it is still saving, or after saving failed, continues the same draft. */
const sessions = new Map<string, Entry>();

function entryForVisit(appointmentId: string): Entry {
  const existing = sessions.get(appointmentId);
  if (existing) return existing;
  const entry: Entry = {
    session: createFicheSession({
      load: () => fetchFicheVisit(appointmentId),
      loadVisits: fetchEarlierVisits,
      countEarlierFiches,
      loadCatalog: (visit) => fetchFicheCatalog(visit.companyId),
      save: (draft) => saveFiche({ appointmentId, ...draft }),
    }),
    users: 0,
  };
  sessions.set(appointmentId, entry);
  return entry;
}

/** Owns the fiche of the visit on screen: loads it, and saves pending edits on the way out. */
export function useVisitFiche(appointmentId: string | null): FicheSession | null {
  const t = useTranslations("fiche");
  const entry = useMemo(
    () => (appointmentId ? entryForVisit(appointmentId) : null),
    [appointmentId],
  );

  useEffect(() => {
    if (!entry || !appointmentId) return;
    const { session } = entry;
    sessions.set(appointmentId, entry);
    entry.users += 1;
    void session.reload();

    const onHide = () => {
      if (document.visibilityState === "hidden") void session.flush();
    };
    const onLeave = (event: BeforeUnloadEvent) => {
      const { save } = session.getSnapshot();
      if (save !== "saving" && save !== "failed") return;
      void session.flush();
      event.preventDefault();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onLeave);

    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onLeave);
      entry.users -= 1;
      void session.flush().then((clean) => {
        if (entry.users > 0) return;
        if (clean) sessions.delete(appointmentId);
        else toast.error(t("saveFailed"), { description: t("saveFailedHint") });
      });
    };
  }, [entry, appointmentId, t]);

  return entry?.session ?? null;
}

const noSubscription = () => () => {};
const emptySnapshot = () => EMPTY_FICHE;

export function useFicheSnapshot(session: FicheSession | null): FicheSnapshot {
  return useSyncExternalStore(
    session?.subscribe ?? noSubscription,
    session?.getSnapshot ?? emptySnapshot,
    emptySnapshot,
  );
}
