import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { DeviceEventEmitter, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { FormSkeleton } from '@/components/content-skeletons';
import { EmptyState } from '@/components/empty-state';
import { Button, ErrorBanner, Field, FormScreen, ListGroup, ListRow, OptionCard, SectionHeader, TextField } from '@/components/ui';
import { Colors, Design } from '@/constants/theme';
import { useAuth } from '@/contexts/auth-context';
import { useLocation } from '@/contexts/location-context';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { attachBarcodeToProduct, fetchDefaultVariant, fetchProducts, findProductByBarcode, type ManagedProduct } from '@/lib/api/products';
import {
  applyStockCount,
  findCountVariant,
  loadCountCatalog,
  refreshCountLevels,
  type StocktakeLine,
  type StocktakeMode,
} from '@/lib/api/stock';

const STOCK_SCAN_EVENT = 'stock-scan-barcode';

function parseDecimal(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  if (!normalized) return null;
  const value = Number.parseFloat(normalized);
  return Number.isFinite(value) ? value : null;
}

function formatDelta(value: number) {
  return value > 0 ? `+${value}` : String(value);
}

function unknownLine(code: string, counted: number): StocktakeLine {
  return {
    id: `unknown:${code}`,
    variant_id: null,
    code_raw: code,
    counted,
    snapshot_on_hand: null,
    unit_cost: null,
    unrecognized: true,
    skipped: false,
    count_as_zero: false,
    product_id: null,
    product_name: null,
  };
}

export default function StockScanScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { productId } = useLocalSearchParams<{ productId?: string }>();
  const { companyId } = useAuth();
  const { locationId } = useLocation();
  const colorScheme = useColorScheme() ?? 'light';
  const theme = Colors[colorScheme];
  const styles = createStyles(theme);

  const [mode, setMode] = React.useState<StocktakeMode | null>(null);
  const [sessionOpen, setSessionOpen] = React.useState(false);
  const [lines, setLines] = React.useState<StocktakeLine[]>([]);
  const [reviewing, setReviewing] = React.useState(false);
  const [countUnscannedAsZero, setCountUnscannedAsZero] = React.useState(false);
  const [starting, setStarting] = React.useState(false);
  const [applying, setApplying] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [qtyDrafts, setQtyDrafts] = React.useState<Record<string, string>>({});
  const [costDrafts, setCostDrafts] = React.useState<Record<string, string>>({});
  const [linkingLineId, setLinkingLineId] = React.useState<string | null>(null);
  const [products, setProducts] = React.useState<ManagedProduct[]>([]);
  const [productSearch, setProductSearch] = React.useState('');
  const pendingUnknownRef = React.useRef<string[]>([]);
  const applyKeyRef = React.useRef<string | null>(null);

  const start = async (nextMode: StocktakeMode) => {
    if (!locationId || !companyId) {
      setErrorMessage(t('stockScan.noLocation'));
      return;
    }
    setStarting(true);
    setErrorMessage(null);
    try {
      const catalog = await loadCountCatalog({
        companyId,
        locationId,
        productId: productId ?? null,
      });
      setMode(nextMode);
      setSessionOpen(true);
      setLines(catalog);
      setQtyDrafts({});
      setCostDrafts({});
      applyKeyRef.current = `count:${locationId}:${Date.now()}`;
    } catch {
      setErrorMessage(t('stockScan.failedToStart'));
    } finally {
      setStarting(false);
    }
  };

  const applyCounted = React.useCallback((variantId: string, quantity: number, product?: { product_id: string; name?: string | null }) => {
    setLines((current) => {
      const existing = current.find((line) => line.variant_id === variantId);
      if (existing) {
        return current.map((line) =>
          line.variant_id === variantId
            ? { ...line, counted: (line.counted ?? 0) + quantity, skipped: false }
            : line
        );
      }
      return [
        ...current,
        {
          id: variantId,
          variant_id: variantId,
          code_raw: null,
          counted: quantity,
          snapshot_on_hand: 0,
          unit_cost: null,
          unrecognized: false,
          skipped: false,
          count_as_zero: false,
          product_id: product?.product_id ?? null,
          product_name: product?.name ?? null,
        },
      ];
    });
    setQtyDrafts((current) => {
      const previous = Number.parseFloat(current[variantId] ?? '');
      const next = (Number.isFinite(previous) ? previous : 0) + quantity;
      return { ...current, [variantId]: String(next) };
    });
  }, []);

  const handleScan = React.useCallback(
    async (code: string) => {
      if (!sessionOpen || !companyId) return;
      const trimmed = code.trim();
      if (!trimmed) return;
      try {
        const variant = await findCountVariant(companyId, trimmed);
        if (!variant) {
          setLines((current) => {
            const existing = current.find((line) => line.unrecognized && line.code_raw === trimmed);
            if (existing) {
              return current.map((line) =>
                line.id === existing.id
                  ? { ...line, counted: (line.counted ?? 0) + 1, skipped: false }
                  : line
              );
            }
            return [...current, unknownLine(trimmed, 1)];
          });
        } else if (productId && variant.product_id !== productId) {
          setErrorMessage(t('stockScan.failedToScan'));
          return;
        } else {
          applyCounted(variant.id, 1, { product_id: variant.product_id });
        }
        setErrorMessage(null);
      } catch {
        setErrorMessage(t('stockScan.failedToScan'));
      }
    },
    [applyCounted, companyId, productId, sessionOpen, t]
  );

  React.useEffect(() => {
    const sub = DeviceEventEmitter.addListener(STOCK_SCAN_EVENT, ({ code }: { code: string }) => {
      void handleScan(code);
    });
    return () => sub.remove();
  }, [handleScan]);

  const resolveUnknown = React.useCallback(
    async (code: string, product: ManagedProduct) => {
      const variant = await fetchDefaultVariant(product.id);
      if (!variant) throw new Error('Default variant not found');
      setLines((current) => {
        const unknown = current.find((line) => line.unrecognized && line.code_raw === code);
        const counted = unknown?.counted ?? 0;
        const withoutUnknown = current.filter((line) => line.id !== unknown?.id);
        const existing = withoutUnknown.find((line) => line.variant_id === variant.id);
        if (existing) {
          return withoutUnknown.map((line) =>
            line.variant_id === variant.id
              ? {
                  ...line,
                  counted: (line.counted ?? 0) + counted,
                  product_id: product.id,
                  product_name: product.name,
                }
              : line
          );
        }
        return [
          ...withoutUnknown,
          {
            id: variant.id,
            variant_id: variant.id,
            code_raw: code,
            counted,
            snapshot_on_hand: 0,
            unit_cost: variant.cost_price,
            unrecognized: false,
            skipped: false,
            count_as_zero: false,
            product_id: product.id,
            product_name: product.name,
          },
        ];
      });
    },
    []
  );

  useFocusEffect(
    React.useCallback(() => {
      if (!sessionOpen || !companyId) return;
      const pending = pendingUnknownRef.current;
      if (pending.length === 0) return;
      pendingUnknownRef.current = [];
      (async () => {
        for (const code of pending) {
          if (!code) continue;
          const product = await findProductByBarcode(companyId, code);
          if (!product) {
            pendingUnknownRef.current.push(code);
            continue;
          }
          await resolveUnknown(code, product);
        }
      })().catch(() => {});
    }, [companyId, resolveUnknown, sessionOpen])
  );

  React.useEffect(() => {
    if (!companyId || !linkingLineId) return;
    fetchProducts(companyId).then(setProducts).catch(() => {});
  }, [companyId, linkingLineId]);

  const saveLine = (line: StocktakeLine) => {
    const quantity = parseDecimal(qtyDrafts[line.id] ?? '') ?? line.counted ?? 0;
    const unitCost = mode === 'new' ? parseDecimal(costDrafts[line.id] ?? '') : line.unit_cost;
    setLines((current) =>
      current.map((item) =>
        item.id === line.id ? { ...item, counted: quantity, unit_cost: unitCost ?? item.unit_cost } : item
      )
    );
  };

  const handleLink = async (line: StocktakeLine, product: ManagedProduct) => {
    if (!line.code_raw) return;
    try {
      await attachBarcodeToProduct(product.id, line.code_raw);
      await resolveUnknown(line.code_raw, product);
      setLinkingLineId(null);
      setProductSearch('');
    } catch {
      setErrorMessage(t('stockScan.failedToSave'));
    }
  };

  const openReview = async () => {
    if (!locationId) return;
    try {
      const next = await refreshCountLevels(locationId, lines);
      setLines(next);
      setReviewing(true);
      setErrorMessage(null);
    } catch {
      setErrorMessage(t('stockScan.failedToSave'));
    }
  };

  const handleApply = async () => {
    if (!locationId || !mode) return;
    setApplying(true);
    setErrorMessage(null);
    try {
      const countedLines = lines
        .filter((line) => line.variant_id && !line.unrecognized && !line.skipped && line.counted != null)
        .map((line) => ({
          variant_id: line.variant_id as string,
          counted: parseDecimal(qtyDrafts[line.id] ?? '') ?? line.counted ?? 0,
          unit_cost: mode === 'new' ? parseDecimal(costDrafts[line.id] ?? '') ?? line.unit_cost : null,
        }));
      await applyStockCount({
        locationId,
        mode,
        lines: countedLines,
        countUnscannedAsZero: mode === 'actual' && countUnscannedAsZero,
        productId: productId ?? null,
        idempotencyKey: applyKeyRef.current,
      });
      router.back();
    } catch {
      setErrorMessage(t('stockScan.failedToApply'));
    } finally {
      setApplying(false);
    }
  };

  const recognized = lines.filter((line) => line.variant_id && !line.unrecognized && (line.counted != null || reviewing));
  const scannedRecognized = recognized.filter((line) => line.counted != null);
  const unrecognized = lines.filter((line) => line.unrecognized && !line.skipped);
  const skippedUnknown = lines.filter((line) => line.unrecognized && line.skipped);
  const unscanned = lines.filter((line) => line.variant_id && !line.unrecognized && line.counted == null);
  const filteredProducts = products.filter((product) => {
    const term = productSearch.trim().toLowerCase();
    if (!term) return true;
    return `${product.name ?? ''} ${product.sku ?? ''} ${product.barcode ?? ''}`.toLowerCase().includes(term);
  });

  if (!locationId) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['left', 'right', 'bottom']}>
        <Stack.Screen options={{ headerShown: true, title: t('stockScan.title') }} />
        <EmptyState icon="inventory" title={t('stockScan.noLocation')} />
      </SafeAreaView>
    );
  }

  if (!mode || !sessionOpen) {
    return (
      <>
        <Stack.Screen options={{ headerShown: true, title: t('stockScan.title') }} />
        <FormScreen>
          <ErrorBanner message={errorMessage} />
          <OptionCard
            title={t('stockScan.modeActual')}
            icon="inventory"
            selected={mode === 'actual'}
            onPress={() => start('actual')}
            style={styles.modeCard}
          />
          <Text style={[styles.hint, { color: theme.muted }]}>{t('stockScan.modeActualHint')}</Text>
          <OptionCard
            title={t('stockScan.modeNew')}
            icon="add"
            selected={mode === 'new'}
            onPress={() => start('new')}
            style={styles.modeCard}
          />
          <Text style={[styles.hint, { color: theme.muted }]}>{t('stockScan.modeNewHint')}</Text>
          {starting ? <FormSkeleton /> : null}
        </FormScreen>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: reviewing ? t('stockScan.review') : t('stockScan.title') }} />
      <FormScreen
        footer={
          reviewing ? (
            <Button label={t('stockScan.confirm')} onPress={handleApply} loading={applying} />
          ) : (
            <Button
              label={t('stockScan.done')}
              onPress={() => void openReview()}
              disabled={scannedRecognized.length === 0 && unrecognized.length === 0}
            />
          )
        }>
        <ErrorBanner message={errorMessage} />

        {!reviewing ? (
          <>
            <Button
              label={scannedRecognized.length > 0 ? t('stockScan.continueScan') : t('stockScan.startScan')}
              icon="barcode"
              onPress={() =>
                router.push({
                  pathname: '/barcode-scanner',
                  params: { event: STOCK_SCAN_EVENT, continuous: '1', title: t('stockScan.title') },
                })
              }
            />

            {scannedRecognized.length === 0 && unrecognized.length === 0 ? (
              <EmptyState compact icon="barcode" title={t('stockScan.empty')} />
            ) : null}

            {scannedRecognized.length > 0 ? (
              <ListGroup>
                {scannedRecognized.map((line) => (
                  <View key={line.id} style={styles.lineBlock}>
                    <ListRow
                      title={line.product_name || t('products.unnamed')}
                      subtitle={`${t('stockScan.scannedQty')}: ${line.counted ?? 0}`}
                      value={String(line.counted ?? 0)}
                      chevron={false}
                    />
                    <View style={styles.lineFields}>
                      <TextField
                        label={t('stockScan.quantity')}
                        value={qtyDrafts[line.id] ?? String(line.counted ?? 0)}
                        onChangeText={(value) => setQtyDrafts((current) => ({ ...current, [line.id]: value }))}
                        onBlur={() => saveLine(line)}
                        keyboardType="decimal-pad"
                      />
                      {mode === 'new' ? (
                        <TextField
                          label={t('stockScan.unitCost')}
                          value={costDrafts[line.id] ?? (line.unit_cost != null ? String(line.unit_cost) : '')}
                          onChangeText={(value) => setCostDrafts((current) => ({ ...current, [line.id]: value }))}
                          onBlur={() => saveLine(line)}
                          keyboardType="decimal-pad"
                        />
                      ) : null}
                    </View>
                  </View>
                ))}
              </ListGroup>
            ) : null}

            {unrecognized.length > 0 || skippedUnknown.length > 0 ? (
              <View style={styles.section}>
                <SectionHeader title={t('stockScan.unrecognized')} />
                {[...unrecognized, ...skippedUnknown].map((line) => {
                  const skipped = line.skipped;
                  return (
                    <View key={line.id} style={[styles.unknownCard, { borderColor: theme.border, backgroundColor: theme.card }]}>
                      <Text style={[styles.unknownCode, { color: theme.text }]}>{line.code_raw}</Text>
                      <Text style={[styles.unknownMeta, { color: theme.muted }]}>
                        {skipped ? t('stockScan.skipped') : `${t('stockScan.scannedQty')}: ${line.counted ?? 0}`}
                      </Text>
                      {skipped ? null : (
                        <View style={styles.unknownActions}>
                          <Button
                            label={t('stockScan.linkToProduct')}
                            variant="secondary"
                            size="medium"
                            onPress={() => setLinkingLineId(line.id)}
                          />
                          <Button
                            label={t('stockScan.createProduct')}
                            variant="secondary"
                            size="medium"
                            onPress={() => {
                              pendingUnknownRef.current = [...pendingUnknownRef.current, line.code_raw ?? ''];
                              router.push({
                                pathname: '/products/new',
                                params: { barcode: line.code_raw ?? '', fromStockScan: '1' },
                              });
                            }}
                          />
                          <Button
                            label={t('stockScan.skip')}
                            variant="ghost"
                            size="medium"
                            onPress={() => {
                              setLines((current) =>
                                current.map((item) => (item.id === line.id ? { ...item, skipped: true } : item))
                              );
                            }}
                          />
                        </View>
                      )}
                      {linkingLineId === line.id ? (
                        <View style={styles.linkPicker}>
                          <TextField
                            placeholder={t('stockScan.searchProducts')}
                            value={productSearch}
                            onChangeText={setProductSearch}
                          />
                          <ListGroup>
                            {filteredProducts.slice(0, 12).map((product) => (
                              <ListRow
                                key={product.id}
                                title={product.name || t('products.unnamed')}
                                chevron={false}
                                onPress={() => handleLink(line, product)}
                              />
                            ))}
                          </ListGroup>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </>
        ) : (
          <>
            {mode === 'actual' ? (
              <Text style={[styles.hint, { color: theme.muted }]}>{t('stockScan.unscannedStay')}</Text>
            ) : null}
            <ListGroup>
              {scannedRecognized.map((line) => {
                const scanned = parseDecimal(qtyDrafts[line.id] ?? '') ?? line.counted ?? 0;
                const current = line.snapshot_on_hand ?? 0;
                const delta = mode === 'new' ? scanned : scanned - current;
                return (
                  <ListRow
                    key={line.id}
                    title={line.product_name || t('products.unnamed')}
                    subtitle={`${t('stockScan.scannedQty')} ${scanned} · ${t('stockScan.currentStock')} ${current} · ${t('stockScan.delta')} ${formatDelta(delta)}`}
                    value={formatDelta(delta)}
                    chevron={false}
                  />
                );
              })}
            </ListGroup>
            {mode === 'actual' && unscanned.length > 0 ? (
              <View style={styles.section}>
                <SectionHeader title={t('stockScan.unscanned')} />
                <ListGroup>
                  {unscanned.map((line) => (
                    <ListRow
                      key={line.id}
                      title={line.product_name || t('products.unnamed')}
                      subtitle={`${t('stockScan.currentStock')} ${line.snapshot_on_hand ?? 0}`}
                      value={countUnscannedAsZero ? '0' : t('stockScan.unchanged')}
                      chevron={false}
                    />
                  ))}
                </ListGroup>
                <Button
                  label={t('stockScan.countUnscannedAsZero')}
                  variant={countUnscannedAsZero ? 'primary' : 'secondary'}
                  onPress={() => setCountUnscannedAsZero((value) => !value)}
                />
              </View>
            ) : null}
            {mode === 'new'
              ? scannedRecognized.map((line) => (
                  <Field key={line.id} label={`${line.product_name || t('products.unnamed')} · ${t('stockScan.unitCost')}`}>
                    <TextField
                      value={costDrafts[line.id] ?? (line.unit_cost != null ? String(line.unit_cost) : '')}
                      onChangeText={(value) => setCostDrafts((current) => ({ ...current, [line.id]: value }))}
                      onBlur={() => saveLine(line)}
                      keyboardType="decimal-pad"
                    />
                  </Field>
                ))
              : null}
          </>
        )}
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
    modeCard: {
      width: '100%',
      alignItems: 'flex-start',
    },
    section: {
      gap: 10,
    },
    lineBlock: {
      paddingBottom: 8,
    },
    lineFields: {
      paddingHorizontal: 16,
      gap: 10,
    },
    unknownCard: {
      borderWidth: 1,
      borderRadius: Design.cardRadius,
      padding: 14,
      gap: 8,
    },
    unknownCode: {
      fontSize: 16,
      fontWeight: '700',
    },
    unknownMeta: {
      fontSize: 13,
    },
    unknownActions: {
      gap: 8,
    },
    linkPicker: {
      gap: 10,
      marginTop: 4,
    },
    hint: {
      fontSize: 13,
      lineHeight: 18,
    },
  });
