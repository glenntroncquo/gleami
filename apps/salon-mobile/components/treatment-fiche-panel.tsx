import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import React from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';

import { ActionFooter, PillButton } from '@/components/action-footer';
import { AppIcon } from '@/components/app-icon';
import { BottlePill } from '@/components/bottle-opened';
import { getListHeaderLabel, toDateKey, toDateKeyFromSalonClock } from '@/components/calendar/date-utils';
import { RowListSkeleton } from '@/components/content-skeletons';
import { EmptyState } from '@/components/empty-state';
import { Pressable } from '@/components/pressable-scale';
import { ScreenScrollView as ScrollView } from '@/components/screen-scroll-view';
import { SwipeActionRow } from '@/components/swipeable-row';
import { useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import { useFicheSnapshot } from '@/hooks/use-fiche-session';
import type { TreatmentFicheDraftLine } from '@/lib/api/treatment-fiche';
import {
  cleanQuantityInput,
  draftLinesFromFiche,
  formatAmount,
  hasSameFormula,
  lineDetails,
  lineHasDetails,
  stepQuantity,
  type FicheLine,
  type FicheSession,
} from '@/lib/fiche-draft';
import { lastUseOfLine, visitAge, type FicheVisit } from '@/lib/fiche-history';

function useVisitAge() {
  const { t } = useTranslation();
  return (visit: FicheVisit) => {
    const age = visitAge(toDateKeyFromSalonClock(visit.start), toDateKey(new Date()));
    if (!age) return null;
    return 'count' in age ? t(`fiche.age.${age.unit}`, { count: age.count }) : t(`fiche.age.${age.unit}`);
  };
}

/** Product, what was mixed, and how much. Formulas wrap: a cut-off formula is useless. */
function FormulaRow({ line, trailing }: { line: TreatmentFicheDraftLine; trailing?: React.ReactNode }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const details = lineDetails(line).trim();
  const amount = formatAmount(line);
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={[styles.strong, { color: theme.text }]}>{line.productName.trim() || t('fiche.product')}</Text>
        {details ? <Text style={[styles.meta, { color: theme.muted }]}>{details}</Text> : null}
      </View>
      {amount ? <Text style={[styles.strong, styles.amount, { color: theme.text }]}>{amount}</Text> : trailing}
    </View>
  );
}

/** One earlier visit: what was done, when, by whom, and with which formula. */
export function FicheVisitCard({
  visit,
  onPress,
  copy,
}: {
  visit: FicheVisit;
  onPress: () => void;
  /** Offers the formula for the fiche being filled in. */
  copy?: { lines: TreatmentFicheDraftLine[]; session: FicheSession };
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const age = useVisitAge()(visit);
  const lines = draftLinesFromFiche(visit.fiche);
  const copied = !!copy && lines.every((line) => hasSameFormula(copy.lines, line));

  return (
    <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.background }]}>
      <View style={styles.cardHeader}>
        <Pressable onPress={onPress} style={styles.cardTitle}>
          <Text style={[styles.strong, { color: theme.text }]}>
            {visit.treatments.join(' + ') || t('fiche.unknownTreatment')}
          </Text>
          <Text style={[styles.meta, { color: theme.muted }]}>
            {[age, getListHeaderLabel(toDateKeyFromSalonClock(visit.start)), visit.staff.join(', ')]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </Pressable>
        {copy && lines.length > 0 ? (
          <PillButton
            label={t(copied ? 'fiche.copied' : 'fiche.useSame')}
            icon={copied ? 'check' : undefined}
            disabled={copied}
            selected={copied}
            onPress={() => {
              if (!visit.fiche) return;
              Haptics.selectionAsync();
              copy.session.copyFiche(visit.fiche);
            }}
          />
        ) : null}
      </View>
      {lines.map((line, index) => (
        <View
          key={visit.fiche?.lines[index]?.id ?? index}
          style={[styles.divided, { borderTopColor: theme.border }]}>
          <FormulaRow line={line} />
        </View>
      ))}
      {visit.fiche?.notes?.trim() ? (
        <Text style={[styles.body, styles.divided, styles.cardNotes, { color: theme.text, borderTopColor: theme.border }]}>
          {visit.fiche.notes.trim()}
        </Text>
      ) : null}
    </View>
  );
}

/** The product being filled in, opened in place of its row. */
function LineEditor({
  line,
  session,
  last,
  bottle,
  onClose,
  onRemove,
}: {
  line: FicheLine;
  session: FicheSession;
  last: TreatmentFicheDraftLine | null;
  bottle: React.ReactNode;
  onClose: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const update = (patch: Partial<TreatmentFicheDraftLine>) => session.updateLine(line.key, patch);
  const step = (direction: 1 | -1) => {
    Haptics.selectionAsync();
    update({ quantity: stepQuantity(line.quantity, line.unit, direction) });
  };
  const units = ['g', 'ml', t('fiche.unitPiece')];
  if (line.unit.trim() && !units.includes(line.unit)) units.push(line.unit);
  const lastAmount = last ? formatAmount(last) : '';
  const lastLabel = lastAmount ? t('fiche.lastAmount', { amount: lastAmount }) : '';

  return (
    <View style={[styles.editor, { borderColor: theme.focus, backgroundColor: theme.background }]}>
      <View style={styles.between}>
        <Pressable accessibilityState={{ expanded: true }} onPress={onClose} style={styles.editorTitle}>
          <Text style={[styles.strong, { color: theme.text }]}>{line.productName || t('fiche.product')}</Text>
        </Pressable>
        {last && lastLabel ? (
          lineHasDetails(line) ? (
            <Text style={[styles.small, { color: theme.muted }]}>{lastLabel}</Text>
          ) : (
            <PillButton
              label={lastLabel}
              onPress={() => {
                Haptics.selectionAsync();
                update({ specification: last.specification, quantity: last.quantity, unit: last.unit, note: last.note });
              }}
            />
          )
        ) : null}
      </View>

      <View style={styles.stepper}>
        <Pressable
          disabled={!line.quantity.trim()}
          accessibilityLabel={t('fiche.less')}
          onPress={() => step(-1)}
          style={[styles.round, { backgroundColor: theme.surfaceRaised }, !line.quantity.trim() && styles.dimmed]}>
          <AppIcon name="remove" size={22} color={theme.text} />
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
        <Pressable
          accessibilityLabel={t('fiche.more')}
          onPress={() => step(1)}
          style={[styles.round, { backgroundColor: theme.surfaceRaised }]}>
          <AppIcon name="add" size={22} color={theme.text} />
        </Pressable>
      </View>

      <View style={styles.units}>
        {units.map((unit) => {
          const selected = line.unit === unit;
          return (
            <Pressable
              key={unit}
              hitSlop={2}
              onPress={() => update({ unit: selected ? '' : unit })}
              accessibilityLabel={`${t('fiche.unit')}: ${unit}`}
              accessibilityState={{ selected }}
              style={[
                styles.unit,
                { backgroundColor: selected ? theme.text : theme.background, borderColor: selected ? theme.text : theme.border },
              ]}>
              <Text style={[styles.unitText, { color: selected ? theme.background : theme.text }]}>{unit}</Text>
            </Pressable>
          );
        })}
      </View>

      <TextInput
        value={lineDetails(line)}
        // Older fiches kept a separate note per product. Editing folds it into this one field.
        onChangeText={(specification) => update({ specification, note: '' })}
        placeholder={t('fiche.specification')}
        placeholderTextColor={theme.muted}
        accessibilityLabel={t('fiche.specification')}
        autoCorrect={false}
        multiline
        style={[styles.details, { color: theme.text, backgroundColor: theme.field }]}
      />

      <View style={styles.between}>
        <View style={styles.rowText}>{bottle}</View>
        <Pressable accessibilityLabel={t('fiche.removeLine')} onPress={onRemove} style={styles.remove}>
          <AppIcon name="delete" size={20} color={theme.muted} />
        </Pressable>
      </View>
    </View>
  );
}

/** Fills the space under the tabs: it scrolls itself and pins its main action to the bottom. */
export function TreatmentFichePanel({
  visit,
  session,
  locationId,
}: {
  visit: FicheVisit;
  session: FicheSession | null;
  /** Where the visit takes place, and so whose stock its products come from. */
  locationId: string | null;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const theme = useTheme();
  const visitAgeLabel = useVisitAge();
  const snapshot = useFicheSnapshot(session);
  const { lines, notes, history } = snapshot;
  const visits = snapshot.visits.filter((earlier) => earlier.fiche);
  const { appointmentId } = visit;
  const [openKey, setOpenKey] = React.useState<string | null>(null);
  /** Once someone starts on today's fiche, clearing it must not bring the previous one back. */
  const [started, setStarted] = React.useState(false);

  if (!session) return <EmptyState compact title={t('fiche.needsClient')} />;

  const empty = lines.length === 0 && !notes.trim();
  const undecided = empty && !started && visits.length === 0 && history === 'loading';
  if (snapshot.status === 'loading' || (snapshot.status === 'ready' && undecided)) {
    return <RowListSkeleton count={4} avatar={false} />;
  }
  if (snapshot.status === 'failed') {
    return (
      <EmptyState
        compact
        title={t('fiche.loadFailed')}
        actionLabel={t('fiche.retry')}
        onAction={() => void session.reload()}
      />
    );
  }

  const last = visits[0];
  if (empty && !started && last?.fiche) {
    const { fiche } = last;
    return (
      <View style={styles.flex}>
        <ScrollView contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{t('fiche.lastTime')}</Text>
          <Text style={[styles.meta, { color: theme.muted }]}>
            {[visitAgeLabel(last) ?? getListHeaderLabel(toDateKeyFromSalonClock(last.start)), last.staff.join(', ')]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          <View style={styles.lines}>
            {draftLinesFromFiche(fiche).map((line, index) => (
              <View key={fiche.lines[index]?.id ?? index} style={[styles.openRow, { borderBottomColor: theme.border }]}>
                <FormulaRow line={line} />
              </View>
            ))}
          </View>
          {fiche.notes?.trim() ? (
            <Text style={[styles.body, styles.lastNotes, { color: theme.text }]}>{fiche.notes.trim()}</Text>
          ) : null}
        </ScrollView>
        <ActionFooter
          label={t('fiche.useSame')}
          onPress={() => {
            Haptics.selectionAsync();
            setStarted(true);
            session.copyFiche(fiche);
          }}>
          <Pressable onPress={() => setStarted(true)}>
            <Text style={[styles.strong, { color: theme.text }]}>{t('fiche.startEmpty')}</Text>
          </Pressable>
        </ActionFooter>
      </View>
    );
  }

  const visitDay = toDateKeyFromSalonClock(visit.start);
  const pickProducts = () =>
    router.push({ pathname: '/appointment/fiche-product-picker', params: { appointmentId } });
  const removeLine = (key: string) => {
    setStarted(true);
    session.removeLine(key);
  };

  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content}>
        {snapshot.save === 'failed' ? (
          <View accessibilityRole="alert" style={[styles.failed, { backgroundColor: theme.errorSurface }]}>
            <Text style={[styles.failedText, { color: theme.error }]}>{t('fiche.saveFailed')}</Text>
            <Pressable onPress={() => void session.flush()} style={styles.retry}>
              <Text style={[styles.retryText, { color: theme.error }]}>{t('fiche.retry')}</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.between}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
            {visitDay === toDateKey(new Date()) ? t('fiche.age.today') : getListHeaderLabel(visitDay)}
          </Text>
          {lines.length > 0 ? <PillButton icon="add" label={t('fiche.product')} onPress={pickProducts} /> : null}
        </View>

        <View style={styles.lines}>
          {lines.map((line) => (
            <Animated.View key={line.key} layout={LinearTransition.duration(220)}>
              {line.key === openKey ? (
                <Animated.View entering={FadeIn.duration(200)}>
                  <LineEditor
                    line={line}
                    session={session}
                    last={lastUseOfLine(visits, lines, line.key)?.line ?? null}
                    bottle={
                      line.productId && locationId ? (
                        <BottlePill productId={line.productId} locationId={locationId} appointmentId={appointmentId} />
                      ) : null
                    }
                    onClose={() => setOpenKey(null)}
                    onRemove={() => removeLine(line.key)}
                  />
                </Animated.View>
              ) : (
                <SwipeActionRow
                  destructive
                  icon="delete"
                  actionLabel={t('fiche.removeLine')}
                  onAction={() => removeLine(line.key)}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setOpenKey(line.key);
                  }}>
                  <View style={[styles.openRow, { borderBottomColor: theme.border, backgroundColor: theme.background }]}>
                    <FormulaRow
                      line={line}
                      trailing={<Text style={[styles.meta, { color: theme.muted }]}>{t('fiche.addAmount')}</Text>}
                    />
                  </View>
                </SwipeActionRow>
              )}
            </Animated.View>
          ))}
        </View>

        <TextInput
          multiline
          scrollEnabled={false}
          value={notes}
          onChangeText={(value) => {
            setStarted(true);
            session.setNotes(value);
          }}
          onBlur={() => void session.flush()}
          placeholder={t('fiche.technique')}
          placeholderTextColor={theme.muted}
          accessibilityLabel={t('fiche.technique')}
          style={[styles.notes, { color: theme.text }]}
        />

        {history === 'failed' ? (
          <EmptyState
            compact
            title={t('fiche.historyFailed')}
            actionLabel={t('fiche.retry')}
            onAction={() => void session.loadMoreVisits()}
          />
        ) : visits.length > 0 ? (
          <Pressable
            onPress={() => router.push({ pathname: '/appointment/fiche-history', params: { appointmentId } })}
            style={[styles.history, { borderTopColor: theme.border }]}>
            <Text style={[styles.strong, styles.flex, { color: theme.text }]}>{t('fiche.earlierVisits')}</Text>
            {snapshot.earlierFiches ? (
              <Text style={[styles.small, { color: theme.muted }]}>{snapshot.earlierFiches}</Text>
            ) : null}
            <AppIcon name="chevronRight" size={18} color={theme.muted} />
          </Pressable>
        ) : null}
      </ScrollView>
      {lines.length === 0 ? <ActionFooter label={t('fiche.selectProducts')} onPress={pickProducts} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: Design.screenPadding, paddingTop: 24, paddingBottom: 32 },
  title: { flexShrink: 1, fontSize: 22, lineHeight: 30, fontWeight: '700', letterSpacing: -0.4 },
  strong: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24 },
  meta: { fontSize: 14, lineHeight: 20, marginTop: 3 },
  small: { fontSize: 14, lineHeight: 20 },
  between: { minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  lines: { marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 16 },
  rowText: { flex: 1, alignItems: 'flex-start' },
  amount: { fontVariant: ['tabular-nums'] },
  openRow: { borderBottomWidth: StyleSheet.hairlineWidth },
  lastNotes: { paddingTop: 18 },
  notes: { minHeight: 64, fontSize: 16, lineHeight: 24, paddingHorizontal: 0, paddingVertical: 18, textAlignVertical: 'top' },
  history: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  card: { borderWidth: 1, borderRadius: 16, borderCurve: 'continuous', paddingHorizontal: 16 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  cardTitle: { flex: 1 },
  cardNotes: { paddingVertical: 14 },
  divided: { borderTopWidth: StyleSheet.hairlineWidth },
  editor: { borderWidth: 2, borderRadius: 16, borderCurve: 'continuous', padding: 16, marginVertical: 8, gap: 14 },
  editorTitle: { flex: 1 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  round: { width: 48, height: 48, borderRadius: 24, alignItems: 'center' },
  dimmed: { opacity: 0.4 },
  amountInput: { flex: 1, height: 56, padding: 0, fontSize: 40, fontWeight: '700', letterSpacing: -1, textAlign: 'center' },
  units: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  unit: { height: 40, minHeight: 40, paddingHorizontal: 16, alignItems: 'center', borderWidth: 1, borderRadius: Design.pillRadius },
  unitText: { fontSize: 14, fontWeight: '600' },
  details: { minHeight: 48, fontSize: 16, lineHeight: 22, borderRadius: 14, paddingHorizontal: 14, paddingTop: 13, paddingBottom: 13 },
  remove: { alignItems: 'center', marginRight: -10 },
  failed: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, paddingLeft: 14, paddingRight: 6, marginBottom: 16 },
  failedText: { flex: 1, fontSize: 13, fontWeight: '600', paddingVertical: 10 },
  retry: { paddingHorizontal: 8 },
  retryText: { fontSize: 14, fontWeight: '700' },
});
