import { Pressable } from '@/components/pressable-scale';
import { AppIcon } from '@/components/app-icon';
import { Button, ErrorBanner, Field, FieldRow, FormScreen, ListGroup, ListRow, SectionHeader, SwitchRow, TextField } from '@/components/ui';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { Alert, DeviceEventEmitter, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { FormSkeleton } from '@/components/content-skeletons';
import { TaxonomyChipPicker } from '@/components/taxonomy-chip-picker';
import { Colors, Design } from '@/constants/theme';
import { useAuth } from '@/contexts/auth-context';
import { useLocation } from '@/contexts/location-context';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  AdjustStockReason,
  InventoryMovement,
  LocationStock,
  ManagedProduct,
  ProductTaxonomyRow,
  ProductVariant,
  adjustStock,
  createProductLine,
  deleteProduct,
  fetchDefaultVariant,
  fetchLocationStock,
  fetchMovements,
  fetchProduct,
  fetchProductCategories,
  fetchProductLines,
  generateInstoreBarcode,
  updateProduct,
} from '@/lib/api/products';

const BARCODE_SCAN_EVENT = 'product-barcode-scanned';
const ADJUST_REASONS: AdjustStockReason[] = [
  'damage',
  'expiry',
  'theft',
  'internal_use',
  'stock_found',
  'manual_correction',
];

function parseDecimal(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  if (!normalized) return null;
  const value = Number.parseFloat(normalized);
  return Number.isFinite(value) ? value : null;
}

function formatDelta(value: number) {
  return value > 0 ? `+${value}` : String(value);
}

export default function ProductDetailScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { companyId } = useAuth();
  const { locationId } = useLocation();
  const colorScheme = useColorScheme() ?? 'light';
  const theme = Colors[colorScheme];
  const styles = createStyles(theme);

  const [product, setProduct] = React.useState<ManagedProduct | null>(null);
  const [variant, setVariant] = React.useState<ProductVariant | null>(null);
  const [locationStock, setLocationStock] = React.useState<LocationStock | null>(null);
  const [movements, setMovements] = React.useState<InventoryMovement[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [adjusting, setAdjusting] = React.useState(false);
  const [generatingBarcode, setGeneratingBarcode] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const [name, setName] = React.useState('');
  const [sku, setSku] = React.useState('');
  const [barcode, setBarcode] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [costPrice, setCostPrice] = React.useState('');
  const [priceInclVat, setPriceInclVat] = React.useState('');
  const [vatRate, setVatRate] = React.useState('21');
  const [active, setActive] = React.useState(true);
  const [categoryId, setCategoryId] = React.useState<string | null>(null);
  const [lineId, setLineId] = React.useState<string | null>(null);
  const [categories, setCategories] = React.useState<ProductTaxonomyRow[]>([]);
  const [lines, setLines] = React.useState<ProductTaxonomyRow[]>([]);

  const [adjustReason, setAdjustReason] = React.useState<AdjustStockReason>('manual_correction');
  const [adjustDirection, setAdjustDirection] = React.useState<'increase' | 'decrease'>('decrease');
  const [adjustQty, setAdjustQty] = React.useState('1');
  const [adjustNote, setAdjustNote] = React.useState('');

  const loadStock = React.useCallback(async (productId: string) => {
    const defaultVariant = await fetchDefaultVariant(productId);
    setVariant(defaultVariant);
    if (!defaultVariant || !locationId) {
      setLocationStock(null);
      setMovements([]);
      return;
    }
    const [stock, history] = await Promise.all([
      fetchLocationStock(defaultVariant.id, locationId),
      fetchMovements(defaultVariant.id, locationId),
    ]);
    setLocationStock(stock);
    setMovements(history);
  }, [locationId]);

  const load = React.useCallback(async () => {
    if (!id) return;
    try {
      const data = await fetchProduct(id);
      if (!data) {
        setErrorMessage(t('products.failedToLoad'));
        return;
      }
      setProduct(data);
      setName(data.name || '');
      setSku(data.sku || '');
      setBarcode(data.barcode || '');
      setDescription(data.description || '');
      setCostPrice(data.cost_price != null ? String(data.cost_price) : '');
      setPriceInclVat(data.price_gross != null ? String(data.price_gross) : '');
      setVatRate(data.vat_rate != null ? String(data.vat_rate) : '21');
      setActive(data.active ?? true);
      setCategoryId(data.product_category_id);
      setLineId(data.product_line_id);
      await loadStock(data.id);
      setErrorMessage(null);
    } catch {
      setErrorMessage(t('products.failedToLoad'));
    } finally {
      setLoading(false);
    }
  }, [id, loadStock, t]);

  React.useEffect(() => {
    load();
  }, [load]);

  useFocusEffect(
    React.useCallback(() => {
      if (!id || loading) return;
      loadStock(id).catch(() => {});
    }, [id, loadStock, loading])
  );

  React.useEffect(() => {
    if (!companyId) return;
    Promise.all([fetchProductCategories(), fetchProductLines(companyId)])
      .then(([cats, prodLines]) => {
        setCategories(cats);
        setLines(prodLines);
      })
      .catch(() => {});
  }, [companyId]);

  React.useEffect(() => {
    const sub = DeviceEventEmitter.addListener(BARCODE_SCAN_EVENT, ({ code }: { code: string }) => {
      setBarcode(code);
    });
    return () => sub.remove();
  }, []);

  const canSave = name.trim().length > 0 && priceInclVat.trim().length > 0 && !saving;
  const parsedAdjustQty = Math.max(0, Math.trunc(parseDecimal(adjustQty) ?? 0));
  const canAdjust = !!variant && !!locationId && parsedAdjustQty > 0 && !adjusting;

  const handleSave = async () => {
    if (!id || !canSave) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      const priceGross = parseDecimal(priceInclVat) ?? 0;
      const vat = parseDecimal(vatRate) ?? 21;
      const priceNet = priceGross / (1 + vat / 100);
      await updateProduct(id, {
        name: name.trim(),
        sku: sku.trim() || null,
        barcode: barcode.trim() || null,
        description: description.trim() || null,
        costPrice: parseDecimal(costPrice),
        priceGross,
        priceNet,
        vatRate: vat,
        active,
        productCategoryId: categoryId,
        productLineId: lineId,
      });
      router.back();
    } catch {
      setErrorMessage(t('products.failedToSave'));
    } finally {
      setSaving(false);
    }
  };

  const handleAdjust = async () => {
    if (!variant || !locationId || !canAdjust) return;
    setAdjusting(true);
    setErrorMessage(null);
    try {
      const quantityDelta = adjustDirection === 'increase' ? parsedAdjustQty : -parsedAdjustQty;
      const stock = await adjustStock({
        variantId: variant.id,
        locationId,
        quantityDelta,
        reason: adjustReason,
        note: adjustNote.trim() || null,
        unitCost: parseDecimal(costPrice),
      });
      setLocationStock(stock);
      setMovements(await fetchMovements(variant.id, locationId));
      setAdjustQty('1');
      setAdjustNote('');
    } catch {
      setErrorMessage(t('products.adjust.failed'));
    } finally {
      setAdjusting(false);
    }
  };

  const handleDelete = () => {
    if (!id) return;
    Alert.alert(t('products.deleteConfirmTitle'), t('products.deleteConfirmMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          setDeleting(true);
          try {
            await deleteProduct(id);
            router.back();
          } catch {
            setErrorMessage(t('products.failedToDelete'));
          } finally {
            setDeleting(false);
          }
        },
      },
    ]);
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['left', 'right', 'bottom']}>
        <Stack.Screen options={{ headerShown: true, title: t('products.edit') }} />
        <FormSkeleton />
      </SafeAreaView>
    );
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: product?.name || t('products.edit') }} />
      <FormScreen footer={<Button label={t('client.save')} onPress={handleSave} loading={saving} disabled={!canSave} />}>
        <ErrorBanner message={errorMessage} />

        <TextField
          label={t('products.form.name')}
          placeholder={t('products.form.namePlaceholder')}
          value={name}
          onChangeText={setName}
        />

        <TextField
          label={t('products.form.sku')}
          placeholder={t('products.form.skuPlaceholder')}
          value={sku}
          onChangeText={setSku}
          autoCapitalize="characters"
        />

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
              accessibilityLabel={t('products.form.barcode')}
              style={styles.scanButton}
              onPress={() => router.push({ pathname: '/barcode-scanner', params: { event: BARCODE_SCAN_EVENT } })}>
              <AppIcon name="barcode" size={20} color={theme.text} />
            </Pressable>
          </View>
        </Field>
        {!barcode.trim() ? (
          <Button
            label={t('products.generateBarcode')}
            variant="secondary"
            loading={generatingBarcode}
            onPress={() => {
              if (!id) return;
              setGeneratingBarcode(true);
              generateInstoreBarcode(id)
                .then(setBarcode)
                .catch(() => setErrorMessage(t('products.generateBarcodeFailed')))
                .finally(() => setGeneratingBarcode(false));
            }}
          />
        ) : null}

        <TextField
          label={t('products.form.description')}
          placeholder={t('products.form.descriptionPlaceholder')}
          value={description}
          onChangeText={setDescription}
          multiline
        />

        <Field label={t('products.form.productCategory')}>
          <TaxonomyChipPicker
            options={categories}
            selectedId={categoryId}
            onSelect={setCategoryId}
            noneLabel={t('products.form.noneOption')}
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
            onCreate={(newName) => createProductLine(companyId!, newName)}
          />
        </Field>

        <FieldRow>
          <TextField
            label={t('products.form.costPrice')}
            placeholder="0.00"
            value={costPrice}
            onChangeText={setCostPrice}
            keyboardType="decimal-pad"
          />
          <TextField
            label={t('products.form.priceInclVat')}
            placeholder="0.00"
            value={priceInclVat}
            onChangeText={setPriceInclVat}
            keyboardType="decimal-pad"
          />
        </FieldRow>

        <TextField
          label={t('products.form.vatRate')}
          placeholder="21"
          value={vatRate}
          onChangeText={setVatRate}
          keyboardType="decimal-pad"
        />

        <Field label={t('products.form.locationStock')}>
          <View style={[styles.stockCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={styles.stockStat}>
              <Text style={[styles.stockLabel, { color: theme.muted }]}>{t('products.form.onHand')}</Text>
              <Text style={[styles.stockValue, { color: theme.text }]}>{locationStock?.on_hand ?? 0}</Text>
            </View>
            <View style={styles.stockStat}>
              <Text style={[styles.stockLabel, { color: theme.muted }]}>{t('products.form.available')}</Text>
              <Text style={[styles.stockValue, { color: theme.text }]}>{locationStock?.available ?? 0}</Text>
            </View>
            <View style={styles.stockStat}>
              <Text style={[styles.stockLabel, { color: theme.muted }]}>{t('products.form.committed')}</Text>
              <Text style={[styles.stockValue, { color: theme.text }]}>{locationStock?.committed ?? 0}</Text>
            </View>
          </View>
        </Field>

        <Button
          label={t('products.scanStock')}
          icon="barcode"
          variant="secondary"
          onPress={() => router.push({ pathname: '/stock/scan' as never, params: { productId: id } })}
        />

        <SectionHeader title={t('products.adjustStock')} />
        <Field label={t('products.adjust.reason')}>
          <View style={styles.reasonWrap}>
            {ADJUST_REASONS.map((reason) => {
              const selected = adjustReason === reason;
              return (
                <Pressable
                  key={reason}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setAdjustReason(reason);
                    if (reason === 'stock_found') setAdjustDirection('increase');
                    if (reason === 'damage' || reason === 'expiry' || reason === 'theft' || reason === 'internal_use') {
                      setAdjustDirection('decrease');
                    }
                  }}
                  style={[
                    styles.reasonChip,
                    {
                      borderColor: selected ? theme.brandBlue : theme.border,
                      backgroundColor: selected ? theme.blueTint : theme.card,
                    },
                  ]}>
                  <Text style={[styles.reasonChipText, { color: theme.text }]}>{t(`products.adjust.reasons.${reason}`)}</Text>
                </Pressable>
              );
            })}
          </View>
        </Field>
        <FieldRow>
          <Button
            label={t('products.adjust.decrease')}
            variant={adjustDirection === 'decrease' ? 'primary' : 'secondary'}
            onPress={() => setAdjustDirection('decrease')}
          />
          <Button
            label={t('products.adjust.increase')}
            variant={adjustDirection === 'increase' ? 'primary' : 'secondary'}
            onPress={() => setAdjustDirection('increase')}
          />
        </FieldRow>
        <TextField
          label={t('products.adjust.quantity')}
          placeholder="1"
          value={adjustQty}
          onChangeText={setAdjustQty}
          keyboardType="number-pad"
        />
        <TextField
          label={t('products.adjust.note')}
          placeholder={t('products.adjust.notePlaceholder')}
          value={adjustNote}
          onChangeText={setAdjustNote}
        />
        <Button
          label={t('products.adjust.apply')}
          onPress={handleAdjust}
          loading={adjusting}
          disabled={!canAdjust}
        />

        <SectionHeader title={t('products.movements.title')} />
        {movements.length === 0 ? (
          <Text style={[styles.emptyMovements, { color: theme.muted }]}>{t('products.movements.empty')}</Text>
        ) : (
          <ListGroup>
            {movements.map((movement) => (
              <ListRow
                key={movement.id}
                title={t(`products.movements.reasons.${movement.reason}`, { defaultValue: movement.reason })}
                subtitle={[new Date(movement.occurred_at).toLocaleString(), movement.note].filter(Boolean).join(' · ')}
                value={formatDelta(movement.quantity_delta)}
                chevron={false}
              />
            ))}
          </ListGroup>
        )}

        <ListGroup>
          <SwitchRow title={t('products.form.active')} value={active} onValueChange={setActive} />
        </ListGroup>

        <Button
          label={t('common.delete')}
          icon="delete"
          variant="destructive"
          onPress={handleDelete}
          loading={deleting}
        />
      </FormScreen>
    </>
  );
}

const createStyles = (theme: typeof Colors.light) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: theme.background,
    },
    flex: { flex: 1 },
    barcodeRow: {
      flexDirection: 'row',
      gap: 8,
      alignItems: 'center',
    },
    scanButton: {
      width: 50,
      height: 50,
      borderRadius: Design.controlRadius,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.card,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stockCard: {
      flexDirection: 'row',
      borderWidth: 1,
      borderRadius: Design.controlRadius,
      paddingVertical: 14,
      paddingHorizontal: 12,
    },
    stockStat: {
      flex: 1,
      alignItems: 'center',
      gap: 4,
    },
    stockLabel: {
      fontSize: 12,
      fontWeight: '600',
    },
    stockValue: {
      fontSize: 20,
      fontWeight: '700',
    },
    reasonWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    reasonChip: {
      borderWidth: 1,
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    reasonChipText: {
      fontSize: 13,
      fontWeight: '600',
    },
    emptyMovements: {
      fontSize: 13,
    },
  });
