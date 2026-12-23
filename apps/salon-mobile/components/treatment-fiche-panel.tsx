import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { AppIcon } from '@/components/app-icon';
import {
  formatSalonWallClock,
  getListHeaderLabel,
  toDateKey,
  toDateKeyFromSalonClock,
} from '@/components/calendar/date-utils';
import { RowListSkeleton } from '@/components/content-skeletons';
import { EmptyState } from '@/components/empty-state';
import { Pressable } from '@/components/pressable-scale';
import { SwipeActionRow } from '@/components/swipeable-row';
import { Button, ListGroup, ListRow, SectionHeader, TextField, useTheme } from '@/components/ui';
import { useFicheSnapshot } from '@/hooks/use-fiche-session';
import type { TreatmentFicheDraftLine } from '@/lib/api/treatment-fiche';
import {
  draftLinesFromFiche,
  formatAmount,
  formatFormula,
  hasSameFormula,
  type FicheSession,
  type FicheSnapshot,
} from '@/lib/fiche-draft';
import { visitAge, type FicheVisit } from '@/lib/fiche-history';

function useVisitAge() {
  const { t } = useTranslation();
  return (visit: FicheVisit) => {
    const age = visitAge(toDateKeyFromSalonClock(visit.start), toDateKey(new Date()));
    if (!age) return null;
    return 'count' in age ? t(`fiche.age.${age.unit}`, { count: age.count }) : t(`fiche.age.${age.unit}`);
  };
}

/** Product, what was mixed, and how much. Formulas wrap: a cut-off formula is useless. */
function FormulaRow({
  line,
  productLine,
  trailing,
}: {
  line: TreatmentFicheDraftLine;
  productLine?: string | null;
  trailing?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const formula = formatFormula(line);
  const amount = formatAmount(line);
  return (
    <View style={styles.formulaRow}>
      <View style={styles.formulaText}>
        <Text style={[styles.product, { color: theme.text }]}>{line.productName.trim() || t('fiche.product')}</Text>
        {productLine ? <Text style={[styles.meta, { color: theme.muted }]}>{productLine}</Text> : null}
        {formula ? <Text style={[styles.formula, { color: theme.text }]}>{formula}</Text> : null}
      </View>
      {amount ? <Text style={[styles.amount, { color: theme.text }]}>{amount}</Text> : null}
      {trailing}
    </View>
  );
}

function SaveStatus({ save }: { save: FicheSnapshot['save'] }) {
  const { t } = useTranslation();
  const theme = useTheme();
  if (save !== 'saving' && save !== 'saved') return null;
  return (
    <View style={styles.status} accessibilityLiveRegion="polite">
      {save === 'saving' ? (
        <ActivityIndicator size="small" color={theme.muted} />
      ) : (
        <AppIcon name="check" size={15} color={theme.success} />
      )}
      <Text style={[styles.meta, { color: theme.muted }]}>{t(save === 'saving' ? 'fiche.saving' : 'fiche.saved')}</Text>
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
  const allCopied = !!copy && lines.every((line) => hasSameFormula(copy.lines, line));

  return (
    <ListGroup inset={16}>
      <Pressable onPress={onPress} style={styles.visitHeader}>
        <View style={[styles.colorBar, { backgroundColor: visit.color }]} />
        <View style={styles.formulaText}>
          <Text style={[styles.visitTitle, { color: theme.text }]}>
            {visit.treatments.join(' + ') || t('fiche.unknownTreatment')}
          </Text>
          <Text style={[styles.meta, { color: theme.muted }]}>
            {[age, getListHeaderLabel(toDateKeyFromSalonClock(visit.start)), visit.staff.join(', ')]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {visit.fiche ? null : (
            <Text style={[styles.meta, { color: theme.muted }]}>{t('fiche.nothingNoted')}</Text>
          )}
        </View>
        <AppIcon name="chevronRight" size={16} color={theme.muted} />
      </Pressable>
      {lines.map((line, index) => {
        const added = !!copy && hasSameFormula(copy.lines, line);
        return (
          <FormulaRow
            key={visit.fiche?.lines[index]?.id ?? index}
            line={line}
            productLine={visit.fiche?.lines[index]?.product?.product_line?.name}
            trailing={
              copy ? (
                <Pressable
                  disabled={added}
                  onPress={() => {
                    Haptics.selectionAsync();
                    copy.session.addLine(line);
                  }}
                  accessibilityLabel={t(added ? 'fiche.alreadyAdded' : 'fiche.useAgain', { product: line.productName })}
                  style={styles.iconButton}>
                  <AppIcon name={added ? 'check' : 'add'} size={20} color={added ? theme.success : theme.text} />
                </Pressable>
              ) : null
            }
          />
        );
      })}
      {visit.fiche?.notes ? (
        <Text style={[styles.visitNotes, { color: theme.text }]}>{visit.fiche.notes}</Text>
      ) : null}
      {copy && visit.fiche && lines.length > 0 ? (
        <Pressable
          disabled={allCopied}
          onPress={() => {
            if (!visit.fiche) return;
            Haptics.selectionAsync();
            copy.session.copyFiche(visit.fiche);
          }}
          style={styles.copy}>
          <AppIcon
            name={allCopied ? 'check' : 'refresh'}
            size={17}
            color={allCopied ? theme.success : theme.brandBlue}
          />
          <Text style={[styles.copyText, { color: allCopied ? theme.muted : theme.brandBlue }]}>
            {t(allCopied ? 'fiche.copied' : 'fiche.copyAll')}
          </Text>
        </Pressable>
      ) : null}
    </ListGroup>
  );
}

function VisitHistory({ snapshot, session }: { snapshot: FicheSnapshot; session: FicheSession }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { visits, history, hasMoreVisits } = snapshot;

  return (
    <View>
      <SectionHeader title={t('fiche.earlierVisits')} />
      <View style={styles.visits}>
        {visits.map((earlier) => (
          <FicheVisitCard
            key={earlier.appointmentId}
            visit={earlier}
            copy={{ lines: snapshot.lines, session }}
            onPress={() =>
              router.push({ pathname: '/appointment/[id]', params: { id: earlier.appointmentId } })
            }
          />
        ))}
        {history === 'loading' && visits.length === 0 ? (
          <RowListSkeleton count={3} avatar={false} style={styles.skeleton} />
        ) : history === 'failed' ? (
          <EmptyState
            compact
            title={t('fiche.historyFailed')}
            actionLabel={t('fiche.retry')}
            onAction={() => void session.loadMoreVisits()}
          />
        ) : hasMoreVisits ? (
          <Button
            label={t('fiche.showEarlier')}
            variant="secondary"
            size="medium"
            loading={history === 'loading'}
            onPress={() => void session.loadMoreVisits()}
          />
        ) : visits.length === 0 ? (
          <EmptyState compact title={t('fiche.noEarlierVisits')} subtitle={t('fiche.noEarlierVisitsHint')} />
        ) : null}
      </View>
    </View>
  );
}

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
  const snapshot = useFicheSnapshot(session);
  const { lines, catalog } = snapshot;
  const { appointmentId } = visit;
  const visitDay = toDateKeyFromSalonClock(visit.start);
  const dayLabel = visitDay === toDateKey(new Date()) ? t('fiche.age.today') : getListHeaderLabel(visitDay);

  if (!session) return <EmptyState compact title={t('fiche.needsClient')} />;
  if (snapshot.status === 'loading') return <RowListSkeleton count={4} avatar={false} style={styles.skeleton} />;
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

  const productLineById = new Map(catalog?.map((product) => [product.id, product.product_line?.name]));

  return (
    <View style={styles.wrap}>
      {snapshot.save === 'failed' ? (
        <View accessibilityRole="alert" style={[styles.failed, { backgroundColor: theme.errorSurface }]}>
          <Text style={[styles.failedText, { color: theme.error }]}>{t('fiche.saveFailed')}</Text>
          <Pressable onPress={() => void session.flush()} style={styles.retry}>
            <Text style={[styles.retryText, { color: theme.error }]}>{t('fiche.retry')}</Text>
          </Pressable>
        </View>
      ) : null}

      <View>
        <View style={styles.today}>
          <View style={[styles.colorBar, { backgroundColor: visit.color }]} />
          <View style={styles.formulaText}>
            <Text accessibilityRole="header" style={[styles.todayTitle, { color: theme.text }]}>
              {visit.treatments.join(' + ') || t('fiche.unknownTreatment')}
            </Text>
            <Text style={[styles.meta, { color: theme.muted }]}>
              {[dayLabel, formatSalonWallClock(visit.start), visit.staff.join(', ')].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <SaveStatus save={snapshot.save} />
        </View>
        <ListGroup inset={16}>
          {lines.map((line) => (
            <SwipeActionRow
              key={line.key}
              destructive
              icon="delete"
              actionLabel={t('fiche.removeLine')}
              onAction={() => session.removeLine(line.key)}
              onPress={() =>
                router.push({
                  pathname: '/appointment/fiche-line',
                  params: { appointmentId, lineKey: line.key, locationId: locationId ?? undefined },
                })
              }>
              <View style={{ backgroundColor: theme.card }}>
                <FormulaRow
                  line={line}
                  productLine={line.productId ? productLineById.get(line.productId) : null}
                  trailing={
                    line.quantity.trim() ? (
                      <AppIcon name="chevronRight" size={16} color={theme.muted} />
                    ) : (
                      <Text style={[styles.addAmount, { color: theme.brandBlue }]}>{t('fiche.addAmount')}</Text>
                    )
                  }
                />
              </View>
            </SwipeActionRow>
          ))}
          <ListRow
            icon="add"
            title={t('fiche.addProducts')}
            subtitle={lines.length === 0 ? t('fiche.addProductsHint') : null}
            chevron={false}
            onPress={() =>
              router.push({ pathname: '/appointment/fiche-product-picker', params: { appointmentId } })
            }
          />
        </ListGroup>
      </View>

      <TextField
        multiline
        label={t('fiche.technique')}
        placeholder={t('fiche.notesPlaceholder')}
        value={snapshot.notes}
        onChangeText={session.setNotes}
        onBlur={() => void session.flush()}
      />

      <VisitHistory snapshot={snapshot} session={session} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 24 },
  skeleton: { paddingHorizontal: 0 },
  formulaRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  formulaText: { flex: 1, gap: 2 },
  product: { fontSize: 15.5, lineHeight: 21, fontWeight: '500' },
  meta: { fontSize: 13 },
  formula: { fontSize: 14, lineHeight: 20 },
  amount: { fontSize: 15.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  addAmount: { fontSize: 14, fontWeight: '600' },
  iconButton: { alignItems: 'center', marginRight: -12 },
  today: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 4, paddingTop: 8, marginBottom: 12 },
  todayTitle: { fontSize: 20, lineHeight: 26, fontWeight: '700' },
  colorBar: { width: 4, minHeight: 32, borderRadius: 2, alignSelf: 'stretch' },
  visits: { gap: 12 },
  visitHeader: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  visitTitle: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  visitNotes: { fontSize: 14, lineHeight: 20, paddingHorizontal: 16, paddingVertical: 12 },
  copy: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16 },
  copyText: { fontSize: 14, fontWeight: '600' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  failed: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, paddingLeft: 14, paddingRight: 6 },
  failedText: { flex: 1, fontSize: 13, fontWeight: '600', paddingVertical: 10 },
  retry: { paddingHorizontal: 8 },
  retryText: { fontSize: 14, fontWeight: '700' },
});
