import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  countEarlierFiches,
  fetchEarlierVisits,
  fetchFicheCatalog,
  fetchFicheVisit,
  fetchLooseFiche,
  saveFiche,
  saveLooseFiche,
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

/** A fiche belongs to a visit, or to the client alone. */
export type FicheTarget =
  | { appointmentId: string }
  | { ficheId: string; clientId: string; companyId: string; locationId: string | null };

export function ficheTargetKey(target: FicheTarget): string {
  return "appointmentId" in target ? target.appointmentId : target.ficheId;
}

function entryFor(target: FicheTarget): Entry {
  const key = ficheTargetKey(target);
  const existing = sessions.get(key);
  if (existing) return existing;
  const entry: Entry = {
    session: createFicheSession({
      loadVisits: fetchEarlierVisits,
      countEarlierFiches,
      loadCatalog: (visit) => fetchFicheCatalog(visit.companyId),
      ...("appointmentId" in target
        ? {
            load: () => fetchFicheVisit(target.appointmentId),
            save: (draft) => saveFiche(target.appointmentId, draft),
          }
        : {
            load: () => fetchLooseFiche(target),
            save: (draft) => saveLooseFiche(target, draft),
          }),
    }),
    users: 0,
  };
  sessions.set(key, entry);
  return entry;
}

export function useVisitFiche(appointmentId: string | null): FicheSession | null {
  const target = useMemo(() => (appointmentId ? { appointmentId } : null), [appointmentId]);
  return useFiche(target);
}

/**
 * Owns the fiche on screen: loads it, and saves pending edits on the way out.
 * Keep the target the same object for as long as the fiche is open.
 */
export function useFiche(target: FicheTarget | null): FicheSession | null {
  const t = useTranslations("fiche");
  const entry = useMemo(() => (target ? entryFor(target) : null), [target]);
  const key = target && ficheTargetKey(target);

  useEffect(() => {
    if (!entry || !key) return;
    const { session } = entry;
    sessions.set(key, entry);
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
        if (clean) sessions.delete(key);
        else toast.error(t("saveFailed"), { description: t("saveFailedHint") });
      });
    };
  }, [entry, key, t]);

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
