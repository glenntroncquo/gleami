import { AppIcon } from '@/components/app-icon';
import { useRouter } from 'expo-router';
import React from 'react';
import { DeviceEventEmitter, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  TreatmentFiche,
  TreatmentFicheDraftLine,
  draftLinesFromFiche,
  emptyFicheLine,
  fetchAppointmentFiche,
  fetchPreviousClientFiche,
  saveTreatmentFiche,
} from '@/lib/api/treatment-fiche';
import { FICHE_DRAFT_EVENTS, setFicheDraftLines } from '@/lib/fiche-draft';

type Props = {
  appointmentId: string;
  clientId: string | null;
  companyId: string | null;
};

function formatLine(line: TreatmentFiche['lines'][number]) {
  return [line.product_name, line.specification, line.quantity != null ? `${line.quantity}${line.unit ? ` ${line.unit}` : ''}` : null, line.note]
    .filter(Boolean)
    .join(' · ');
}

function lineSummary(line: TreatmentFicheDraftLine) {
  return [
    line.specification.trim() || null,
    line.quantity.trim() ? `${line.quantity.trim()}${line.unit.trim() ? ` ${line.unit.trim()}` : ''}` : null,
    line.note.trim() || null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function completeLines(lines: TreatmentFicheDraftLine[]) {
  return lines.filter((line) => Boolean(line.productId));
}

export function TreatmentFichePanel({ appointmentId, clientId, companyId }: Props) {
  const { t } = useTranslation();
  const router = useRouter();
  const colorScheme = useColorScheme() ?? 'light';
  const theme = Colors[colorScheme];
  const [notes, setNotes] = React.useState('');
  const [lines, setLines] = React.useState<TreatmentFicheDraftLine[]>([]);
  const [previous, setPrevious] = React.useState<TreatmentFiche | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const linesRef = React.useRef(lines);
  linesRef.current = lines;

  React.useEffect(() => {
    setFicheDraftLines(lines);
  }, [lines]);

  React.useEffect(() => {
    if (!appointmentId || !clientId || !companyId) return;
    Promise.all([fetchAppointmentFiche(appointmentId), fetchPreviousClientFiche(clientId, appointmentId)])
      .then(([fiche, previousFiche]) => {
        setNotes(fiche?.notes ?? '');
        const nextLines = completeLines(draftLinesFromFiche(fiche));
        setLines(nextLines);
        setFicheDraftLines(nextLines);
        setPrevious(previousFiche);
        setError(null);
      })
      .catch(() => setError(t('fiche.loadFailed')));
  }, [appointmentId, clientId, companyId, t]);

  React.useEffect(() => {
    const addSub = DeviceEventEmitter.addListener(
      FICHE_DRAFT_EVENTS.addProduct,
      ({ productId, productName }: { productId: string; productName: string }) => {
        const next = [...linesRef.current, { ...emptyFicheLine(), productId, productName }];
        linesRef.current = next;
        setFicheDraftLines(next);
        setLines(next);
      },
    );
    const updateSub = DeviceEventEmitter.addListener(
      FICHE_DRAFT_EVENTS.updateLine,
      ({ index, line }: { index: number; line: TreatmentFicheDraftLine }) => {
        setLines((current) => {
          const next = current.map((item, lineIndex) => (lineIndex === index ? line : item));
          linesRef.current = next;
          return next;
        });
      },
    );
    return () => {
      addSub.remove();
      updateSub.remove();
    };
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveTreatmentFiche({ appointmentId, notes, lines });
      setError(null);
    } catch {
      setError(t('fiche.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  if (!clientId) {
    return <Text style={{ color: theme.muted }}>{t('fiche.needsClient')}</Text>;
  }

  return (
    <View style={styles.wrap}>
      {error ? <Text style={{ color: theme.error }}>{error}</Text> : null}

      {previous ? (
        <View style={[styles.previous, { backgroundColor: theme.surfaceRaised }]}>
          <Text style={[styles.previousTitle, { color: theme.text }]}>{t('fiche.previous')}</Text>
          {previous.notes ? <Text style={{ color: theme.text }}>{previous.notes}</Text> : null}
          {previous.lines.map((line, index) => (
            <Text key={line.id ?? index} style={{ color: theme.muted }}>
              {formatLine(line)}
            </Text>
          ))}
        </View>
      ) : null}

      {lines.map((line, index) => {
        const summary = lineSummary(line);
        return (
          <Pressable
            key={`${line.productId}-${index}`}
            onPress={() => {
              setFicheDraftLines(lines);
              router.push({ pathname: '/appointment/fiche-line', params: { index: String(index) } });
            }}
            accessibilityRole="button"
            accessibilityLabel={t('fiche.editLine')}
            style={[styles.row, { borderColor: theme.border }]}
          >
            <View style={styles.rowText}>
              <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                {line.productName.trim() || t('fiche.product')}
              </Text>
              {summary ? (
                <Text style={[styles.rowMeta, { color: theme.muted }]} numberOfLines={1}>
                  {summary}
                </Text>
              ) : null}
            </View>
            <Pressable
              onPress={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('fiche.removeLine')}
            >
              <AppIcon name="close" size={18} color={theme.muted} />
            </Pressable>
          </Pressable>
        );
      })}

      <Pressable
        style={styles.addAction}
        onPress={() => {
          if (!companyId) return;
          router.push({ pathname: '/appointment/fiche-product-picker', params: { companyId } });
        }}
      >
        <AppIcon name="add" size={16} color={theme.muted} />
        <Text style={[styles.addActionText, { color: theme.muted }]}>{t('fiche.addLine')}</Text>
      </Pressable>

      {previous ? (
        <Button
          label={t('fiche.copyPrevious')}
          variant="secondary"
          onPress={() => {
            setNotes(previous.notes ?? '');
            setLines(completeLines(draftLinesFromFiche(previous)));
          }}
        />
      ) : null}
      <Button label={t('fiche.save')} onPress={() => void handleSave()} loading={saving} />
    </View>
  );
}

export function TreatmentFicheSummary({ fiche }: { fiche: TreatmentFiche }) {
  const { t } = useTranslation();
  const colorScheme = useColorScheme() ?? 'light';
  const theme = Colors[colorScheme];
  return (
    <View style={styles.wrap}>
      <Text style={[styles.previousTitle, { color: theme.muted }]}>{t('fiche.title')}</Text>
      {fiche.notes ? <Text style={{ color: theme.text }}>{fiche.notes}</Text> : null}
      {fiche.lines.map((line, index) => (
        <Text key={line.id ?? index} style={{ color: theme.muted }}>
          {formatLine(line)}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  previous: { borderRadius: 12, padding: 12, gap: 4 },
  previousTitle: { fontSize: 13, fontWeight: '700' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowMeta: { fontSize: 13, marginTop: 2 },
  addAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'stretch',
    minHeight: 44,
  },
  addActionText: { flex: 1, fontSize: 15, fontWeight: '600' },
});
