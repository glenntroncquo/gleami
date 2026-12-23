import { Stack, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import React from 'react';
import { DeviceEventEmitter, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { AppIcon } from '@/components/app-icon';
import { RowListSkeleton } from '@/components/content-skeletons';
import { EmptyState } from '@/components/empty-state';
import { ScreenScrollView } from '@/components/screen-scroll-view';
import { Button, ErrorBanner, FormFooter, ListGroup, ListRow, useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import { useAuth } from '@/contexts/auth-context';
import { useLocation } from '@/contexts/location-context';
import { attachBarcodeToProduct } from '@/lib/api/products';
import { findCountVariant, loadCountCatalog, type CountItem } from '@/lib/api/stock';
import { STOCK_LINK_EVENT, type StockLinkResult } from '@/lib/stock-scan';

/** Drawing every product of a very large catalogue would make the sheet slow to open. */
const MAX_ROWS = 200;

/** Small sheet over the stock scanner: which product does this unknown barcode belong to? */
export default function LinkProductSheet() {
  const { t } = useTranslation();
  const router = useRouter();
  const navigation = useNavigation();
  const theme = useTheme();
  const { companyId } = useAuth();
  const { locationId } = useLocation();
  const { code, count } = useLocalSearchParams<{ code: string; count: string }>();

  const [items, setItems] = React.useState<CountItem[] | null>(null);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const creating = React.useRef(false);

  const load = React.useCallback(async () => {
    if (!companyId || !locationId) return;
    try {
      const all = await loadCountCatalog({ companyId, locationId });
      setItems(all.filter((item) => item.isDefault).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [companyId, locationId]);

  const finish = React.useCallback(
    (result: StockLinkResult) => {
      DeviceEventEmitter.emit(STOCK_LINK_EVENT, result);
      // The sheet may have been swiped away while saving.
      if (navigation.isFocused()) router.back();
    },
    [navigation, router]
  );

  useFocusEffect(
    React.useCallback(() => {
      if (!creating.current) {
        void load();
        return;
      }
      // Back from the new product form: done if the barcode belongs to a product now.
      creating.current = false;
      if (!companyId || !locationId) return;
      (async () => {
        const variant = await findCountVariant(companyId, code);
        if (!variant) return;
        const [item] = await loadCountCatalog({ companyId, locationId, variantId: variant.id });
        if (item) finish({ code, item });
      })().catch(() => setError(t('stockScan.failedToLink')));
    }, [code, companyId, finish, load, locationId, t])
  );

  const pick = async (item: CountItem) => {
    setBusy(true);
    setError(null);
    try {
      await attachBarcodeToProduct(item.productId, code);
      finish({ code, item });
    } catch {
      setError(t('stockScan.failedToLink'));
      setBusy(false);
    }
  };

  const term = search.trim().toLowerCase();
  const found = (items ?? []).filter((item) => (item.name ?? '').toLowerCase().includes(term));
  const matches = found.slice(0, MAX_ROWS);

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: theme.background }]} edges={['left', 'right', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      {/* Must stay the first child: iOS stretches a scroll view that comes first over the whole sheet, behind the footer. */}
      <View collapsable={false} style={styles.top}>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{t('stockScan.linkTitle')}</Text>
          <Text style={[styles.meta, { color: theme.muted }]}>{t('stockScan.scannedTimes', { code, count: Number(count) || 1 })}</Text>
        </View>
        <ErrorBanner message={error} />
        <View style={[styles.search, { borderColor: theme.border, backgroundColor: theme.card }]}>
          <AppIcon name="search" size={18} color={theme.muted} />
          <TextInput
            style={[styles.searchInput, { color: theme.text }]}
            accessibilityLabel={t('stockScan.search')}
            placeholder={t('stockScan.search')}
            placeholderTextColor={theme.muted}
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            clearButtonMode="while-editing"
          />
        </View>
      </View>
      <ScreenScrollView style={styles.flex} contentContainerStyle={styles.body}>
        {matches.length > 0 ? (
          <ListGroup inset={16}>
            {matches.map((item) => (
              <ListRow key={item.variantId} title={item.name || t('products.unnamed')} chevron={false} disabled={busy} onPress={() => void pick(item)} />
            ))}
          </ListGroup>
        ) : items ? (
          <EmptyState compact title={t('stockScan.noMatch')} />
        ) : loadFailed ? (
          <EmptyState compact title={t('stockScan.failedToStart')} actionLabel={t('stockScan.retry')} onAction={() => void load()} />
        ) : (
          <RowListSkeleton count={4} avatar={false} />
        )}
        {found.length > matches.length ? (
          <Text style={[styles.more, { color: theme.muted }]}>{t('stockScan.moreResults', { count: found.length - matches.length })}</Text>
        ) : null}
      </ScreenScrollView>
      <FormFooter>
        <View style={styles.actions}>
          <Button style={styles.flex} variant="secondary" label={t('stockScan.skip')} disabled={busy} onPress={() => finish({ code, item: null })} />
          <Button
            style={styles.flex}
            label={t('stockScan.newProduct')}
            disabled={busy}
            onPress={() => {
              creating.current = true;
              router.push({ pathname: '/products/new', params: { barcode: code, fromStockScan: '1' } });
            }}
          />
        </View>
      </FormFooter>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: { paddingHorizontal: Design.screenPadding, paddingTop: 28, paddingBottom: 14, gap: 14 },
  body: { paddingHorizontal: Design.screenPadding, paddingBottom: 24, gap: 14 },
  more: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  heading: { gap: 2 },
  title: Design.type.title,
  meta: { fontSize: 14, lineHeight: 20 },
  search: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: Design.controlRadius, paddingHorizontal: 14 },
  searchInput: { flex: 1, fontSize: 16, paddingVertical: 11 },
  actions: { flexDirection: 'row', gap: 10 },
});
