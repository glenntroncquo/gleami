import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Field, ListGroup, TextField } from '@/components/ui';
import { TaxonomyChipPicker } from '@/components/taxonomy-chip-picker';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  CatalogProductOption,
  TreatmentFiche,
  TreatmentFicheDraftLine,
  draftLinesFromFiche,
  emptyFicheLine,
  fetchAppointmentFiche,
  fetchFicheCatalogProducts,
  fetchPreviousClientFiche,
  saveTreatmentFiche,
} from '@/lib/api/treatment-fiche';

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

export function TreatmentFichePanel({ appointmentId, clientId, companyId }: Props) {
  const { t } = useTranslation();
  const colorScheme = useColorScheme() ?? 'light';
  const theme = Colors[colorScheme];
  const [notes, setNotes] = React.useState('');
  const [lines, setLines] = React.useState<TreatmentFicheDraftLine[]>([emptyFicheLine()]);
  const [products, setProducts] = React.useState<CatalogProductOption[]>([]);
  const [previous, setPrevious] = React.useState<TreatmentFiche | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!appointmentId || !clientId || !companyId) return;
    Promise.all([
      fetchAppointmentFiche(appointmentId),
      fetchPreviousClientFiche(clientId, appointmentId),
      fetchFicheCatalogProducts(companyId),
    ])
      .then(([fiche, previousFiche, catalog]) => {
        setNotes(fiche?.notes ?? '');
        setLines(draftLinesFromFiche(fiche));
        setPrevious(previousFiche);
        setProducts(catalog);
        setError(null);
      })
      .catch(() => setError(t('fiche.loadFailed')));
  }, [appointmentId, clientId, companyId, t]);

  const updateLine = (index: number, patch: Partial<TreatmentFicheDraftLine>) => {
    setLines((current) => current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line)));
  };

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
      <Text style={[styles.title, { color: theme.text }]}>{t('fiche.title')}</Text>
      <Text style={[styles.help, { color: theme.muted }]}>{t('fiche.description')}</Text>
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

      <TextField
        label={t('fiche.notes')}
        placeholder={t('fiche.notesPlaceholder')}
        value={notes}
        onChangeText={setNotes}
        multiline
      />

      {lines.map((line, index) => (
        <ListGroup key={index}>
          <Field label={t('fiche.product')}>
            <TaxonomyChipPicker
              options={products.map((product) => ({ id: product.id, name: product.name }))}
              selectedId={line.productId}
              onSelect={(id) => {
                const product = products.find((item) => item.id === id);
                updateLine(index, { productId: id, productName: product?.name || line.productName });
              }}
              noneLabel={t('fiche.typedProduct')}
              theme={theme}
            />
          </Field>
          {!line.productId ? (
            <TextField
              label={t('fiche.typedName')}
              placeholder={t('fiche.typedNamePlaceholder')}
              value={line.productName}
              onChangeText={(value) => updateLine(index, { productName: value })}
            />
          ) : null}
          <TextField
            label={t('fiche.specification')}
            placeholder={t('fiche.specificationPlaceholder')}
            value={line.specification}
            onChangeText={(value) => updateLine(index, { specification: value })}
          />
          <TextField
            label={t('fiche.quantity')}
            value={line.quantity}
            onChangeText={(value) => updateLine(index, { quantity: value })}
            keyboardType="decimal-pad"
          />
          <TextField
            label={t('fiche.unit')}
            placeholder={t('fiche.unitPlaceholder')}
            value={line.unit}
            onChangeText={(value) => updateLine(index, { unit: value })}
          />
          <TextField
            label={t('fiche.lineNote')}
            value={line.note}
            onChangeText={(value) => updateLine(index, { note: value })}
          />
        </ListGroup>
      ))}

      <Button label={t('fiche.addLine')} variant="secondary" onPress={() => setLines((current) => [...current, emptyFicheLine()])} />
      {previous ? (
        <Button
          label={t('fiche.copyPrevious')}
          variant="secondary"
          onPress={() => {
            setNotes(previous.notes ?? '');
            setLines(draftLinesFromFiche(previous));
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
  title: { fontSize: 16, fontWeight: '700' },
  help: { fontSize: 13 },
  previous: { borderRadius: 12, padding: 12, gap: 4 },
  previousTitle: { fontSize: 13, fontWeight: '700' },
});
