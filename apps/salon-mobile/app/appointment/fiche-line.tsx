import * as Haptics from 'expo-haptics';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { AppIcon } from '@/components/app-icon';
import { BottleOpened } from '@/components/bottle-opened';
import { getListHeaderLabel, toDateKeyFromSalonClock } from '@/components/calendar/date-utils';
import { Pressable } from '@/components/pressable-scale';
import { ScreenScrollView as ScrollView } from '@/components/screen-scroll-view';
import { Button, Field, FormFooter, ScreenTitle, TextField, useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import { findOpenFiche, useFicheSnapshot } from '@/hooks/use-fiche-session';
import { cleanQuantityInput, formatAmount, formatFormula, stepQuantity } from '@/lib/fiche-draft';
import { lastUseOfLine } from '@/lib/fiche-history';

export default function FicheLineScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { appointmentId, lineKey, locationId } = useLocalSearchParams<{
    appointmentId: string;
    lineKey: string;
    locationId?: string;
  }>();
  const theme = useTheme();
  const [session] = React.useState(() => findOpenFiche(appointmentId));
  const { lines, visits, catalog } = useFicheSnapshot(session);
  const index = lines.findIndex((item) => item.key === lineKey);
  const line = lines[index];

  if (!session || !line) {
    return <SafeAreaView style={[styles.safeArea, { backgroundColor: theme.background }]} />;
  }

  const productLine = catalog?.find((product) => product.id === line.productId)?.product_line?.name;
  const lastUse = lastUseOfLine(visits, lines, line.key);
  const last = lastUse?.line;
  const lastSummary = last ? [formatFormula(last), formatAmount(last)].filter(Boolean).join(' · ') : '';
  const sameAsLast =
    !!last &&
    last.specification === line.specification &&
    last.quantity === line.quantity &&
    last.unit === line.unit &&
    last.note === line.note;
  const next = [...lines.slice(index + 1), ...lines.slice(0, index)].find((item) => !item.quantity.trim());
  const units = ['ml', 'g', t('fiche.unitPiece')];
  if (line.unit.trim() && !units.includes(line.unit)) units.push(line.unit);

  const update = (patch: Parameters<typeof session.updateLine>[1]) => session.updateLine(line.key, patch);
  const step = (direction: 1 | -1) => {
    Haptics.selectionAsync();
    update({ quantity: stepQuantity(line.quantity, line.unit, direction) });
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: theme.background }]} edges={['left', 'right', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView
        key={line.key}
        contentContainerStyle={styles.scrollContent}
        contentInsetAdjustmentBehavior="automatic">
        <ScreenTitle title={line.productName || t('fiche.product')} subtitle={productLine ?? undefined} />

        {lastUse && last && lastSummary && !sameAsLast ? (
          <View style={[styles.last, { backgroundColor: theme.blueTint }]}>
            <View style={styles.lastText}>
              <Text style={[styles.lastLabel, { color: theme.muted }]}>
                {[getListHeaderLabel(toDateKeyFromSalonClock(lastUse.visit.start)), lastUse.visit.treatments.join(' + ')]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              <Text style={[styles.lastFormula, { color: theme.text }]}>{lastSummary}</Text>
            </View>
            <Button
              label={t('fiche.useSame')}
              size="medium"
              variant="secondary"
              onPress={() =>
                update({ specification: last.specification, quantity: last.quantity, unit: last.unit, note: last.note })
              }
            />
          </View>
        ) : null}

        <Field label={t('fiche.quantity')}>
          <View style={styles.amountRow}>
            <View style={[styles.stepper, { backgroundColor: theme.field, borderColor: theme.border }]}>
              <Pressable
                onPress={() => step(-1)}
                disabled={!line.quantity.trim()}
                accessibilityLabel={t('fiche.less')}
                style={[styles.stepButton, !line.quantity.trim() && styles.dimmed]}>
                <View style={[styles.minus, { backgroundColor: theme.text }]} />
              </Pressable>
              <TextInput
                value={line.quantity}
                onChangeText={(value) => update({ quantity: cleanQuantityInput(value) })}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={theme.muted}
                selectTextOnFocus
                accessibilityLabel={t('fiche.quantity')}
                style={[styles.amountInput, { color: theme.text }]}
              />
              <Pressable onPress={() => step(1)} accessibilityLabel={t('fiche.more')} style={styles.stepButton}>
                <AppIcon name="add" size={20} color={theme.text} />
              </Pressable>
            </View>
          </View>
          <View style={styles.units}>
            {units.map((unit) => {
              const selected = line.unit === unit;
              return (
                <Pressable
                  key={unit}
                  onPress={() => update({ unit: selected ? '' : unit })}
                  accessibilityLabel={`${t('fiche.unit')}: ${unit}`}
                  accessibilityState={{ selected }}
                  style={[
                    styles.unit,
                    {
                      backgroundColor: selected ? theme.text : theme.field,
                      borderColor: selected ? theme.text : theme.border,
                    },
                  ]}>
                  <Text style={[styles.unitText, { color: selected ? theme.background : theme.text }]}>{unit}</Text>
                </Pressable>
              );
            })}
          </View>
        </Field>

        {line.productId && locationId ? (
          <BottleOpened productId={line.productId} locationId={locationId} appointmentId={appointmentId} />
        ) : null}

        <TextField
          label={t('fiche.specification')}
          placeholder={t('fiche.specificationPlaceholder')}
          value={line.specification}
          onChangeText={(specification) => update({ specification })}
          autoCorrect={false}
        />
        <TextField
          label={t('fiche.lineNote')}
          placeholder={t('fiche.lineNotePlaceholder')}
          value={line.note}
          onChangeText={(note) => update({ note })}
        />
      </ScrollView>
      <FormFooter>
        {next ? (
          <View style={styles.footerRow}>
            <Button label={t('fiche.doneEditing')} variant="secondary" onPress={() => router.back()} />
            <Button
              label={t('fiche.nextProduct')}
              onPress={() => router.setParams({ lineKey: next.key })}
              style={styles.flex}
            />
          </View>
        ) : (
          <Button label={t('fiche.doneEditing')} onPress={() => router.back()} />
        )}
      </FormFooter>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  flex: { flex: 1 },
  scrollContent: { paddingHorizontal: Design.screenPadding, paddingTop: 24, paddingBottom: 32, gap: 20 },
  last: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: Design.controlRadius,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  lastText: { flex: 1, gap: 2 },
  lastLabel: { fontSize: 12, fontWeight: '600' },
  lastFormula: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
  amountRow: { flexDirection: 'row' },
  stepper: {
    flex: 1,
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: Design.controlRadius,
  },
  stepButton: { width: 56, height: 56, alignItems: 'center' },
  dimmed: { opacity: 0.35 },
  minus: { width: 14, height: 2, borderRadius: 1 },
  amountInput: { flex: 1, height: 54, fontSize: 22, fontWeight: '600', textAlign: 'center' },
  units: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  unit: { paddingHorizontal: 18, alignItems: 'center', borderWidth: 1, borderRadius: Design.pillRadius },
  unitText: { fontSize: 15, fontWeight: '600' },
  footerRow: { flexDirection: 'row', gap: 10 },
});
