import React from 'react';
import { Alert } from 'react-native';
import { useTranslation } from 'react-i18next';

import { ListGroup, ListRow, SectionHeader } from '@/components/ui';
import { CONSUMER_TERMS_URL, COOKIES_URL, DATA_PROCESSING_URL, getPrivacyUrl, getTermsUrl } from '@/lib/legal';
import { openExternalUrl } from '@/lib/open-external-url';

/** Legal section (header + grouped rows): every document on terms.gleami.eu. */
export function LegalLinkRows() {
  const { t } = useTranslation();
  const documents = [
    { key: 'privacy', url: getPrivacyUrl() },
    { key: 'salonTerms', url: getTermsUrl() },
    { key: 'dataProcessing', url: DATA_PROCESSING_URL },
    { key: 'cookies', url: COOKIES_URL },
    { key: 'consumerTerms', url: CONSUMER_TERMS_URL },
  ] as const;

  const open = async (url: string) => {
    try {
      await openExternalUrl(url);
    } catch {
      Alert.alert(t('legal.failedToOpen'));
    }
  };

  return (
    <>
      <SectionHeader title={t('legal.section')} />
      <ListGroup>
        {documents.map(({ key, url }) =>
          url ? (
            <ListRow key={key} icon={key === 'privacy' ? 'privacy' : 'terms'} title={t(`legal.${key}`)} onPress={() => void open(url)} />
          ) : null
        )}
      </ListGroup>
    </>
  );
}
