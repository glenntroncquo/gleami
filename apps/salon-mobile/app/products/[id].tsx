import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { AppIcon } from '@/components/app-icon';
import { BottleOpened } from '@/components/bottle-opened';
import { DetailSkeleton } from '@/components/content-skeletons';
import { HeaderButton } from '@/components/header-button';
import { Pressable } from '@/components/pressable-scale';
import { parseDecimal } from '@/components/product-form';
import { ScreenScrollView as ScrollView } from '@/components/screen-scroll-view';
import { Button, ErrorBanner, ListGroup, ListRow, SectionHeader, useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import { useLocation } from '@/contexts/location-context';
import {
  fetchDefaultVariant,
  fetchLocationReorder,
  fetchLocationStock,
  fetchMovements,
  fetchProduct,
  type InventoryMovement,
  type LocationStock,
  type ManagedProduct,
  type ProductVariant,
} from '@/lib/api/products';
import { applyStockCount } from '@/lib/api/stock';
import { parseTimestamp } from '@/lib/sales';
import { formatEuro, formatSaleMoment } from '@/lib/sales-format';

const RECENT_MOVEMENTS = 3;
const UNIT_LABEL: Record<string, string> = { ml: 'products.form.unitMl', g: 'products.form.unitG' };

type Details = {
  product: ManagedProduct;
  variant: ProductVariant | null;
  /** Null when stock is not tracked, or no location is chosen. */
  stock: LocationStock | null;
  reorderPoint: number | null;
  movements: InventoryMovement[];
};

async function loadDetails(id: string, locationId: string | null): Promise<Details | null> {
  const [product, variant] = await Promise.all([fetchProduct(id), fetchDefaultVariant(id)]);
  if (!product) return null;
  if (!variant?.track_inventory || !locationId) return { product, variant, stock: null, reorderPoint: null, movements: [] };
  const [stock, reorder, movements] = await Promise.all([
    fetchLocationStock(variant.id, locationId),
    fetchLocationReorder(variant.id, locationId),
    fetchMovements(variant.id, locationId),
  ]);
  return { product, variant, stock, reorderPoint: reorder.reorderPoint, movements };
}

export default function ProductDetailScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { locationId } = useLocation();

  const [details, setDetails] = React.useState<Details | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [showAll, setShowAll] = React.useState(false);
  const [counts, setCounts] = React.useState(0);
  const request = React.useRef(0);

  const load = React.useCallback(async () => {
    if (!id) return;
    const current = ++request.current;
    try {
      const next = await loadDetails(id, locationId ?? null);
      if (current !== request.current) return;
      setDetails(next);
      setError(next ? null : t('products.failedToLoad'));
    } catch {
      if (current === request.current) setError(t('products.failedToLoad'));
    } finally {
      if (current === request.current) setLoading(false);
    }
  }, [id, locationId, t]);

  // Runs again after editing, so changes show straight away.
  useFocusEffect(
    React.useCallback(() => {
      void load();
    }, [load])
  );

  const openEdit = () => router.push({ pathname: '/products/[id]/edit', params: { id } });

  const { product, variant, stock, movements = [] } = details ?? {};
  const content = variant?.content_size ? `${variant.content_size} ${t(UNIT_LABEL[variant.unit_of_measure ?? ''] ?? 'products.form.unitPiece')}` : null;
  const meta = [product?.product_line?.name, product?.product_category?.name, content].filter(Boolean).join(' · ');
  const usedInSalon = product?.kind === 'professional' || product?.kind === 'both';

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: theme.background }]} edges={['left', 'right', 'bottom']}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: '',
          unstable_headerRightItems: () =>
            product ? [{ type: 'button', label: t('client.edit'), tintColor: theme.text, onPress: openEdit }] : [],
          headerRight: () =>
            product ? (
              <HeaderButton onPress={openEdit} hitSlop={8} style={styles.headerButton}>
                <Text style={[styles.headerText, { color: theme.text }]}>{t('client.edit')}</Text>
              </HeaderButton>
            ) : null,
        }}
      />

      {loading ? (
        <DetailSkeleton />
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <ErrorBanner message={error} />

          {product ? (
            <View style={styles.intro}>
              <Text accessibilityRole="header" style={[styles.name, { color: theme.text }]}>{product.name || t('products.unnamed')}</Text>
              {meta ? <Text style={[styles.meta, { color: theme.muted }]}>{meta}</Text> : null}
              <Text style={[styles.price, { color: theme.text }]}>
                {product.price_gross == null ? '—' : formatEuro(product.price_gross)}
                {product.active === false ? <Text style={[styles.meta, { color: theme.muted }]}>{`  ${t('service.inactive')}`}</Text> : null}
              </Text>
            </View>
          ) : null}

          {product && variant && stock && locationId ? (
            <StockCard
              key={`${variant.id}:${locationId}`}
              productId={product.id}
              variantId={variant.id}
              locationId={locationId}
              stock={stock}
              low={details?.reorderPoint != null && stock.available <= details.reorderPoint}
              onSaved={async () => {
                await load();
                setCounts((value) => value + 1);
              }}
            />
          ) : null}

          {product && usedInSalon && locationId ? (
            // The key makes the row pick up a stock count saved above it.
            <BottleOpened key={counts} productId={product.id} locationId={locationId} onChange={() => void load()} />
          ) : null}

          {movements.length > 0 ? (
            <View>
              <SectionHeader title={t('products.movements.title')} />
              <ListGroup inset={16}>
                {movements.slice(0, showAll ? undefined : RECENT_MOVEMENTS).map((movement) => (
                  <ListRow
                    key={movement.id}
                    title={t(`products.movements.reasons.${movement.reason}`, { defaultValue: movement.reason })}
                    subtitle={[formatSaleMoment(parseTimestamp(movement.occurred_at)), movement.note].filter(Boolean).join(' · ')}
                    value={movement.quantity_delta > 0 ? `+${movement.quantity_delta}` : String(movement.quantity_delta)}
                  />
                ))}
                {!showAll && movements.length > RECENT_MOVEMENTS ? (
                  <ListRow title={t('products.movements.showMore')} chevron={false} onPress={() => setShowAll(true)} />
                ) : null}
              </ListGroup>
            </View>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

/** Counting stock is the daily job on this screen, so it needs no edit mode. */
function StockCard({ productId, variantId, locationId, stock, low, onSaved }: {
  productId: string;
  variantId: string;
  locationId: string;
  stock: LocationStock;
  low: boolean;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  // Null follows the stored amount.
  const [draft, setDraft] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  const counted = draft === null ? stock.on_hand : parseDecimal(draft);
  const changed = draft !== null && counted !== stock.on_hand;
  const valid = counted != null && counted >= 0;
  const step = (delta: number) => setDraft(String(Math.max(0, (counted ?? 0) + delta)));

  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await applyStockCount({ locationId, mode: 'actual', lines: [{ variant_id: variantId, counted }], productId });
      await onSaved();
      setDraft(null);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const hint = low
    ? t('products.lowStock')
    : stock.committed > 0
      ? t('products.reserved', { count: stock.committed })
      : t('products.onThisLocation');

  return (
    <View style={[styles.stock, { backgroundColor: theme.card }]}>
      <View style={styles.stockRow}>
        <View style={styles.flex}>
          <Text style={[styles.stockTitle, { color: theme.text }]}>{t('products.stock')}</Text>
          <Text style={[styles.stockHint, { color: low ? theme.warning : theme.muted }]}>{hint}</Text>
        </View>
        <StepButton icon="remove" label={t('products.stockLess')} onPress={() => step(-1)} disabled={saving || (counted ?? 0) <= 0} />
        <TextInput
          style={[styles.stockInput, { color: theme.text }]}
          accessibilityLabel={t('products.form.locationStock')}
          value={draft ?? String(stock.on_hand)}
          onChangeText={setDraft}
          editable={!saving}
          keyboardType="decimal-pad"
          selectTextOnFocus
        />
        <StepButton icon="add" label={t('products.stockMore')} onPress={() => step(1)} disabled={saving} />
      </View>
      {changed ? (
        <View style={styles.stockActions}>
          <Button size="medium" variant="secondary" label={t('common.cancel')} onPress={() => setDraft(null)} disabled={saving} style={styles.flex} />
          <Button size="medium" label={t('client.save')} onPress={() => void save()} loading={saving} disabled={!valid} style={styles.flex} />
        </View>
      ) : null}
      {failed ? <Text accessibilityRole="alert" style={[styles.stockHint, { color: theme.error }]}>{t('products.adjust.failed')}</Text> : null}
    </View>
  );
}

function StepButton({ icon, label, onPress, disabled }: { icon: 'add' | 'remove'; label: string; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={[styles.step, { backgroundColor: theme.surfaceRaised }, disabled && styles.disabled]}>
      <AppIcon name={icon} size={20} color={theme.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerButton: { width: 'auto', paddingHorizontal: 8 },
  headerText: { fontSize: 16, fontWeight: '600' },
  content: { paddingHorizontal: Design.screenPadding, paddingTop: 8, paddingBottom: 32, gap: 24 },
  intro: { gap: 4, paddingHorizontal: 4 },
  name: { fontSize: 28, lineHeight: 34, fontWeight: '600', letterSpacing: -0.4 },
  meta: { fontSize: 15, lineHeight: 21, fontWeight: '400' },
  price: { fontSize: 20, lineHeight: 26, fontWeight: '600', marginTop: 6, fontVariant: ['tabular-nums'] },
  stock: { borderRadius: Design.cardRadius, borderCurve: 'continuous', padding: 16, gap: 14 },
  stockRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stockTitle: { fontSize: 17, fontWeight: '600' },
  stockHint: { fontSize: 13, marginTop: 2 },
  stockInput: { minWidth: 56, height: 44, padding: 0, textAlign: 'center', fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  stockActions: { flexDirection: 'row', gap: 8 },
  step: { width: 44, height: 44, borderRadius: 22, alignItems: 'center' },
  disabled: { opacity: 0.4 },
});
