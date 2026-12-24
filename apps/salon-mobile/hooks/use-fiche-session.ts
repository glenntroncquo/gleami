import React from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, AppState, DeviceEventEmitter } from 'react-native';

import { toDateKeyFromSalonClock } from '@/components/calendar/date-utils';
import {
  countEarlierFiches,
  fetchAppointmentFiche,
  fetchClientVisits,
  fetchFicheCatalogProducts,
  saveTreatmentFiche,
} from '@/lib/api/treatment-fiche';
import { createFicheSession, EMPTY_FICHE, type FicheSession, type FicheSnapshot } from '@/lib/fiche-draft';

export const FICHE_SAVED_EVENT = 'ficheSaved';
export type FicheSaved = { clientId: string; appointmentId: string };

type Visit = {
  appointmentId: string | null;
  clientId: string | null;
  companyId: string | null;
  start: string | null;
};

/** Sheets are separate routes, so they find the open fiche by its visit. */
const sessions = new Map<string, { session: FicheSession; users: number }>();

function sessionForVisit(appointmentId: string, clientId: string, companyId: string, start: string) {
  const existing = sessions.get(appointmentId);
  if (existing) return existing.session;
  const beforeDay = toDateKeyFromSalonClock(start);
  const session = createFicheSession({
    load: () => fetchAppointmentFiche(appointmentId),
    loadVisits: (page) => fetchClientVisits({ clientId, beforeDay, onlyWithFiche: true, ...page }),
    countEarlierFiches: () => countEarlierFiches(clientId, beforeDay),
    loadCatalog: () => fetchFicheCatalogProducts(companyId),
    save: async (draft) => {
      await saveTreatmentFiche({ appointmentId, ...draft });
      DeviceEventEmitter.emit(FICHE_SAVED_EVENT, { clientId, appointmentId } satisfies FicheSaved);
    },
  });
  sessions.set(appointmentId, { session, users: 0 });
  return session;
}

/** Owns the fiche of the visit on screen: loads it, and saves pending edits on the way out. */
export function useVisitFiche({ appointmentId, clientId, companyId, start }: Visit): FicheSession | null {
  const { t } = useTranslation();
  const session = React.useMemo(
    () =>
      appointmentId && clientId && companyId && start
        ? sessionForVisit(appointmentId, clientId, companyId, start)
        : null,
    [appointmentId, clientId, companyId, start],
  );
  const translate = React.useRef(t);
  React.useEffect(() => {
    translate.current = t;
  }, [t]);

  React.useEffect(() => {
    if (!session || !appointmentId) return;
    const entry = sessions.get(appointmentId) ?? { session, users: 0 };
    entry.users += 1;
    sessions.set(appointmentId, entry);
    void session.reload();
    void session.reloadCatalog();
    void session.reloadVisits();

    const appState = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void session.flush();
    });

    // An earlier visit can be opened on top of this one and edited there.
    const saved = DeviceEventEmitter.addListener(FICHE_SAVED_EVENT, (event: FicheSaved) => {
      if (event.clientId === clientId && event.appointmentId !== appointmentId) void session.reloadVisits();
    });

    return () => {
      appState.remove();
      saved.remove();
      entry.users -= 1;
      void session.flush().then((clean) => {
        if (entry.users > 0) return;
        // An unsaved draft stays in memory, so reopening the visit shows it again.
        if (clean) sessions.delete(appointmentId);
        else Alert.alert(translate.current('fiche.saveFailed'), translate.current('fiche.saveFailedHint'));
      });
    };
  }, [session, appointmentId, clientId]);

  return session;
}

/** The fiche opened by the visit screen underneath a sheet. */
export function findOpenFiche(appointmentId: string | undefined): FicheSession | null {
  return (appointmentId && sessions.get(appointmentId)?.session) || null;
}

const noSubscription = () => () => {};
const emptySnapshot = () => EMPTY_FICHE;

export function useFicheSnapshot(session: FicheSession | null): FicheSnapshot {
  return React.useSyncExternalStore(session?.subscribe ?? noSubscription, session?.getSnapshot ?? emptySnapshot);
}
