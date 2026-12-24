import { useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { EmptyState } from '@/components/empty-state';
import { FicheVisitCard } from '@/components/treatment-fiche-panel';
import { Button, FormScreen } from '@/components/ui';
import { findOpenFiche, useFicheSnapshot } from '@/hooks/use-fiche-session';

/** Every earlier fiche of the client, over the visit being filled in. */
export default function FicheHistoryScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { appointmentId } = useLocalSearchParams<{ appointmentId: string }>();
  const [session] = React.useState(() => findOpenFiche(appointmentId));
  const { visits, lines, history, hasMoreVisits } = useFicheSnapshot(session);

  return (
    <FormScreen title={t('fiche.earlierVisits')} closable contentStyle={{ gap: 12 }}>
      {session
        ? visits.filter((visit) => visit.fiche).map((visit) => (
            <FicheVisitCard
              key={visit.appointmentId}
              visit={visit}
              copy={{ lines, session }}
              onPress={() => router.push({ pathname: '/appointment/[id]', params: { id: visit.appointmentId } })}
            />
          ))
        : null}
      {history === 'failed' ? (
        <EmptyState
          compact
          title={t('fiche.historyFailed')}
          actionLabel={t('fiche.retry')}
          onAction={() => void session?.loadMoreVisits()}
        />
      ) : hasMoreVisits ? (
        <Button
          label={t('fiche.showEarlier')}
          variant="secondary"
          size="medium"
          loading={history === 'loading'}
          onPress={() => void session?.loadMoreVisits()}
        />
      ) : null}
    </FormScreen>
  );
}
