import { useRouter } from 'expo-router';
import React from 'react';
import { Alert, DeviceEventEmitter, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { AppIcon } from '@/components/app-icon';
import { Pressable } from '@/components/pressable-scale';
import { TaxonomyChipPicker } from '@/components/taxonomy-chip-picker';
import { Button, ErrorBanner, Field, FieldRow, FormScreen, ListGroup, ListRow, SwitchRow, TextField, useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import { useAuth } from '@/contexts/auth-context';
import {
  createProductLine,
  deleteProductLine,
  fetchProductCategories,
  fetchProductLines,
  type ProductFields,
  type ProductKind,
  type ProductTaxonomyRow,
  type ProductUnit,
} from '@/lib/api/products';
import { withLine } from '@/lib/product-lines';

const BARCODE_SCAN_EVENT = 'product-barcode-scanned';

export function parseDecimal(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  if (!normalized) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

const asText = (value: number | null | undefined) => (value == null ? '' : String(value));

export type ProductFormValues = Omit<ProductFields, 'stockQty' | 'priceNet' | 'description' | 'trackInventory' | 'priceGross'> & {
  priceGross: number | null;
  reorderPoint: number | null;
  reorderQty: number | null;
};

export type ProductFormResult = Omit<ProductFields, 'description'> & Pick<ProductFormValues, 'reorderPoint' | 'reorderQty'>;

export const NEW_PRODUCT: ProductFormValues = {
  name: '',
  sku: null,
  barcode: null,
  costPrice: null,
  priceGross: null,
  vatRate: 21,
  active: true,
  productCategoryId: null,
  productLineId: null,
  kind: 'retail',
  unitOfMeasure: 'ml',
  contentSize: null,
  reorderPoint: null,
  reorderQty: null,
};

/** What staff fill in every time comes first. The rest sits behind "more options". */
export function ProductForm({
  title,
  initial,
  isNew = false,
  askOpeningStock = isNew,
  onSubmit,
  onDelete,
}: {
  title: string;
  initial: ProductFormValues;
  isNew?: boolean;
  askOpeningStock?: boolean;
  onSubmit: (values: ProductFormResult) => Promise<void>;
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const theme = useTheme();
  const { companyId } = useAuth();

  const [name, setName] = React.useState(initial.name);
  const [price, setPrice] = React.useState(asText(initial.priceGross));
  const [openingStock, setOpeningStock] = React.useState('0');
  const [kind, setKind] = React.useState<ProductKind>(initial.kind);
  const [lineId, setLineId] = React.useState(initial.productLineId);
  const [categoryId, setCategoryId] = React.useState(initial.productCategoryId);
  const [barcode, setBarcode] = React.useState(initial.barcode ?? '');
  const [sku, setSku] = React.useState(initial.sku ?? '');
  const [costPrice, setCostPrice] = React.useState(asText(initial.costPrice));
  const [vatRate, setVatRate] = React.useState(asText(initial.vatRate));
  const [unit, setUnit] = React.useState<ProductUnit>(initial.unitOfMeasure);
  const [contentSize, setContentSize] = React.useState(asText(initial.contentSize));
  const [reorderPoint, setReorderPoint] = React.useState(asText(initial.reorderPoint));
  const [reorderQty, setReorderQty] = React.useState(asText(initial.reorderQty));
  const [active, setActive] = React.useState(initial.active);

  // A scanned barcode opens the rest, so staff can see it was filled in.
  const [showMore, setShowMore] = React.useState(isNew && !!initial.barcode);
  const [categories, setCategories] = React.useState<ProductTaxonomyRow[]>([]);
  const [lines, setLines] = React.useState<ProductTaxonomyRow[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!companyId) return;
    Promise.all([fetchProductCategories(), fetchProductLines(companyId)])
      .then(([categoryRows, lineRows]) => {
        setCategories(categoryRows);
        setLines(lineRows);
      })
      .catch(() => {});
  }, [companyId]);

  React.useEffect(() => {
    const subscription = DeviceEventEmitter.addListener(BARCODE_SCAN_EVENT, ({ code }: { code: string }) => setBarcode(code));
    return () => subscription.remove();
  }, []);

  const priceGross = parseDecimal(price);
  const stockQty = parseDecimal(openingStock);
  // Selling price is optional (e.g. professional/backbar). When set, it must be >= 0.
  const priceOk = price.trim() === '' || (priceGross != null && priceGross >= 0);
  const canSave = name.trim().length > 0 && priceOk && (!isNew || stockQty != null) && !saving;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    const vat = parseDecimal(vatRate) ?? 21;
    try {
      await onSubmit({
        name: name.trim(),
        sku: sku.trim() || null,
        barcode: barcode.trim() || null,
        costPrice: parseDecimal(costPrice),
        priceGross,
        priceNet: priceGross == null ? null : priceGross / (1 + vat / 100),
        vatRate: vat,
        stockQty: Math.max(0, Math.trunc(stockQty ?? 0)),
        active,
        productCategoryId: categoryId,
        productLineId: lineId,
        kind,
        unitOfMeasure: unit,
        contentSize: parseDecimal(contentSize),
        trackInventory: true,
        reorderPoint: parseDecimal(reorderPoint),
        reorderQty: parseDecimal(reorderQty),
      });
    } catch {
      setError(t('products.failedToSave'));
    } finally {
      setSaving(false);
    }
  };

  const confirmDeleteLine = (line: ProductTaxonomyRow) => {
    Alert.alert(t('products.deleteLine.title'), t('products.deleteLine.message', { line: line.name ?? '' }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteProductLine(line.id);
            setLines((current) => current.filter((item) => item.id !== line.id));
            setLineId((current) => (current === line.id ? null : current));
          } catch {
            Alert.alert(t('products.deleteLine.error'));
          }
        },
      },
    ]);
  };

  return (
    <FormScreen
      closable
      title={title}
      footer={
        <>
          <ErrorBanner message={error} />
          <Button label={t('client.save')} onPress={handleSave} loading={saving} disabled={!canSave} />
        </>
      }>
      <TextField label={t('products.form.name')} placeholder={t('products.form.namePlaceholder')} value={name} onChangeText={setName} />

      <FieldRow>
        <TextField label={t('products.form.priceInclVat')} placeholder="0.00" value={price} onChangeText={setPrice} keyboardType="decimal-pad" />
        {askOpeningStock ? (
          <TextField label={t('products.form.openingStock')} placeholder="0" value={openingStock} onChangeText={setOpeningStock} keyboardType="number-pad" />
        ) : null}
      </FieldRow>

      <Field label={t('products.form.kind')}>
        <TaxonomyChipPicker
          options={[
            { id: 'retail', name: t('products.form.kindRetail') },
            { id: 'professional', name: t('products.form.kindProfessional') },
            { id: 'both', name: t('products.form.kindBoth') },
          ]}
          selectedId={kind}
          onSelect={(id) => setKind(id as ProductKind)}
          noneLabel=""
          allowNone={false}
          theme={theme}
        />
      </Field>

      <Field label={t('products.form.productLine')}>
        <TaxonomyChipPicker
          options={lines}
          selectedId={lineId}
          onSelect={setLineId}
          noneLabel={t('products.form.noneOption')}
          theme={theme}
          createLabel={t('products.addLine.trigger')}
          createPlaceholder={t('products.addLine.namePlaceholder')}
          createErrorLabel={t('products.addLine.error')}
          deleteLabel={t('products.deleteLine.title')}
          onDelete={confirmDeleteLine}
          onCreate={async (newName) => {
            const line = await createProductLine(companyId!, newName);
            setLines((current) => withLine(current, line));
            return line;
          }}
        />
      </Field>

      <Field label={t('products.form.productCategory')}>
        <TaxonomyChipPicker
          options={categories}
          selectedId={categoryId}
          onSelect={setCategoryId}
          noneLabel={t('products.form.noneOption')}
          theme={theme}
        />
      </Field>

      <ListGroup>
        <ListRow
          title={t('products.moreOptions')}
          subtitle={t('products.moreOptionsHint')}
          chevron={false}
          expanded={showMore}
          onPress={() => setShowMore((value) => !value)}
          trailing={<AppIcon name={showMore ? 'arrowUp' : 'arrowDown'} size={16} color={theme.muted} />}
        />
      </ListGroup>

      {showMore ? (
        <>
          <Field label={t('products.form.barcode')}>
            <View style={styles.barcodeRow}>
              <TextField
                containerStyle={styles.flex}
                accessibilityLabel={t('products.form.barcode')}
                placeholder={t('products.form.barcodePlaceholder')}
                value={barcode}
                onChangeText={setBarcode}
                keyboardType="number-pad"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('checkout.scanBarcode')}
                style={[styles.scanButton, { borderColor: theme.border, backgroundColor: theme.card }]}
                onPress={() => router.push({ pathname: '/barcode-scanner', params: { event: BARCODE_SCAN_EVENT } })}>
                <AppIcon name="barcode" size={20} color={theme.text} />
              </Pressable>
            </View>
          </Field>
          <TextField
            label={t('products.form.sku')}
            placeholder={t('products.form.skuPlaceholder')}
            value={sku}
            onChangeText={setSku}
            autoCapitalize="characters"
          />
          <FieldRow>
            <TextField label={t('products.form.costPrice')} placeholder="0.00" value={costPrice} onChangeText={setCostPrice} keyboardType="decimal-pad" />
            <TextField label={t('products.form.vatRate')} placeholder="21" value={vatRate} onChangeText={setVatRate} keyboardType="decimal-pad" />
          </FieldRow>
          <TextField label={t('products.form.contentSize')} value={contentSize} onChangeText={setContentSize} keyboardType="decimal-pad" />
          <Field label={t('products.form.unit')}>
            <TaxonomyChipPicker
              options={[
                { id: 'ml', name: t('products.form.unitMl') },
                { id: 'g', name: t('products.form.unitG') },
                { id: 'piece', name: t('products.form.unitPiece') },
              ]}
              selectedId={unit}
              onSelect={(id) => setUnit(id as ProductUnit)}
              noneLabel=""
              allowNone={false}
              theme={theme}
            />
          </Field>
          {/* Reorder levels belong to stock at a location, which a new product does not have yet. */}
          {isNew ? null : (
            <FieldRow>
              <TextField label={t('products.form.reorderPoint')} value={reorderPoint} onChangeText={setReorderPoint} keyboardType="decimal-pad" />
              <TextField label={t('products.form.reorderQty')} value={reorderQty} onChangeText={setReorderQty} keyboardType="decimal-pad" />
            </FieldRow>
          )}
          <ListGroup>
            <SwitchRow title={t('products.form.active')} value={active} onValueChange={setActive} />
          </ListGroup>
        </>
      ) : null}

      {onDelete ? <Button label={t('common.delete')} variant="destructive" icon="delete" onPress={onDelete} /> : null}
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  barcodeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  scanButton: { width: 50, height: 50, borderRadius: Design.controlRadius, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
