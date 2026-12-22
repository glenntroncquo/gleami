import { ScreenScrollView as ScrollView } from '@/components/screen-scroll-view';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { DeviceEventEmitter, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { Button, FormFooter, ScreenTitle, TextField, useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import type { TreatmentFicheDraftLine } from '@/lib/api/treatment-fiche';
import { FICHE_DRAFT_EVENTS, getFicheDraftLine, updateFicheDraftLine } from '@/lib/fiche-draft';

export default function FicheLineScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { index } = useLocalSearchParams<{ index: string }>();
  const theme = useTheme();
  const lineIndex = Number(index);
  const initial = getFicheDraftLine(lineIndex);
  const [line, setLine] = React.useState<TreatmentFicheDraftLine | null>(initial);
  const lineRef = React.useRef(line);
  const skipNotify = React.useRef(true);
  lineRef.current = line;

  React.useEffect(() => {
    if (!line) return;
    updateFicheDraftLine(lineIndex, line);
    if (skipNotify.current) {
      skipNotify.current = false;
      return;
    }
    DeviceEventEmitter.emit(FICHE_DRAFT_EVENTS.updateLine, { index: lineIndex, line });
  }, [line, lineIndex]);

  React.useEffect(() => {
    return () => {
      const current = lineRef.current;
      if (!current) return;
      updateFicheDraftLine(lineIndex, current);
      DeviceEventEmitter.emit(FICHE_DRAFT_EVENTS.updateLine, { index: lineIndex, line: current });
    };
  }, [lineIndex]);

  const update = (patch: Partial<TreatmentFicheDraftLine>) => {
    setLine((current) => (current ? { ...current, ...patch } : current));
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: theme.background }]} edges={['left', 'right', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic">
        <ScreenTitle title={line?.productName || t('fiche.product')} />
        <TextField
          label={t('fiche.specification')}
          placeholder={t('fiche.specificationPlaceholder')}
          value={line?.specification ?? ''}
          onChangeText={(specification) => update({ specification })}
        />
        <TextField
          label={t('fiche.quantity')}
          value={line?.quantity ?? ''}
          onChangeText={(quantity) => update({ quantity })}
          keyboardType="decimal-pad"
        />
        <TextField
          label={t('fiche.unit')}
          placeholder={t('fiche.unitPlaceholder')}
          value={line?.unit ?? ''}
          onChangeText={(unit) => update({ unit })}
        />
        <TextField
          label={t('fiche.lineNote')}
          value={line?.note ?? ''}
          onChangeText={(note) => update({ note })}
        />
      </ScrollView>
      <FormFooter>
        <Button label={t('fiche.doneEditing')} onPress={() => router.back()} />
      </FormFooter>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  scrollContent: { paddingHorizontal: Design.screenPadding, paddingTop: 24, paddingBottom: 32, gap: 16 },
});
