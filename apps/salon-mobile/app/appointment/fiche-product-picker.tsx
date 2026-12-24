import * as Haptics from 'expo-haptics';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { ActionFooter } from '@/components/action-footer';
import { AppIcon } from '@/components/app-icon';
import { RowListSkeleton } from '@/components/content-skeletons';
import { EmptyState } from '@/components/empty-state';
import { Pressable } from '@/components/pressable-scale';
import { ScreenScrollView as ScrollView } from '@/components/screen-scroll-view';
import { ChipTabs } from '@/components/sliding-tabs';
import { useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { findOpenFiche, useFicheSnapshot } from '@/hooks/use-fiche-session';
import type { CatalogProductOption } from '@/lib/api/treatment-fiche';
import { groupProductsByLine, lineHasDetails, productsUsedBefore } from '@/lib/fiche-draft';

const USED = 'used';
const NO_LINE = 'no-line';

/** Selectable product, like a service in the marketplace booking flow: lavender with a check when picked. */
function ProductCard({ product, selected, onPress }: { product: CatalogProductOption; selected: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[styles.card, { backgroundColor: theme.background, borderColor: selected ? theme.focus : theme.border }]}>
      <View style={styles.flex}>
        <Text style={[styles.name, { color: theme.text }]}>{product.name || t('fiche.product')}</Text>
        {product.product_line?.name ? (
          <Text style={[styles.meta, { color: theme.muted }]}>{product.product_line.name}</Text>
        ) : null}
      </View>
      <View style={[styles.mark, { backgroundColor: selected ? theme.focus : theme.surfaceRaised }]}>
        <AppIcon name={selected ? 'check' : 'add'} size={selected ? 18 : 20} color={selected ? '#FFFFFF' : theme.text} />
      </View>
    </Pressable>
  );
}

export default function FicheProductPickerScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scheme = useColorScheme();
  const theme = useTheme();
  const { appointmentId } = useLocalSearchParams<{ appointmentId: string }>();
  const [session] = React.useState(() => findOpenFiche(appointmentId));
  const { catalog, catalogFailed, lines, visits } = useFicheSnapshot(session);
  /** Null while the search field is closed. */
  const [search, setSearch] = React.useState<string | null>(null);
  const [sectionKey, setSectionKey] = React.useState<string | null>(null);

  const products = catalog ?? [];
  const query = search?.trim() ?? '';
  const usedBefore = productsUsedBefore(products, visits);
  const groups = groupProductsByLine(products);
  const sections = [
    ...(usedBefore.length > 0 ? [{ key: USED, label: t('fiche.usedBefore'), products: usedBefore }] : []),
    ...groups.map((group) => ({
      key: group.id ?? NO_LINE,
      label: group.name ?? t(groups.length > 1 ? 'fiche.noLine' : 'fiche.allProducts'),
      products: group.products,
    })),
  ];
  const section = sections.find((item) => item.key === sectionKey) ?? sections[0];
  const shown = query ? groupProductsByLine(products, query).flatMap((group) => group.products) : (section?.products ?? []);
  const selectedIds = new Set(lines.map((line) => line.productId));

  const toggleProduct = (product: CatalogProductOption) => {
    if (!session) return;
    Haptics.selectionAsync();
    const used = lines.filter((line) => line.productId === product.id);
    if (used.length === 0) {
      const unit = product.unit_of_measure;
      session.addLine({
        productId: product.id,
        productName: product.name?.trim() || t('fiche.product'),
        specification: '',
        quantity: '',
        // "piece" is the catalog default, so it says nothing about how the product is dosed.
        unit: unit === 'ml' || unit === 'g' ? unit : '',
        note: '',
      });
      return;
    }
    if (!used.some(lineHasDetails)) {
      session.removeProduct(product.id);
      return;
    }
    Alert.alert(t('fiche.removeProductTitle', { product: product.name }), t('fiche.removeProductMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('fiche.removeLine'), style: 'destructive', onPress: () => session.removeProduct(product.id) },
    ]);
  };

  return (
    <View style={[styles.flex, { backgroundColor: theme.background, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} animated />
      <View style={styles.header}>
        {products.length > 0 ? (
          <Pressable
            accessibilityLabel={t('fiche.searchProductPlaceholder')}
            accessibilityState={{ expanded: search !== null }}
            onPress={() => setSearch((current) => (current === null ? '' : null))}
            style={styles.headerButton}>
            <AppIcon name="search" size={22} color={theme.text} />
          </Pressable>
        ) : (
          <View style={styles.headerButton} />
        )}
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: theme.text }]}>
          {t('fiche.products')}
        </Text>
        <Pressable accessibilityLabel={t('common.close')} onPress={() => router.back()} style={styles.headerButton}>
          <AppIcon name="close" size={24} color={theme.text} />
        </Pressable>
      </View>

      {!catalog && !catalogFailed ? (
        <RowListSkeleton count={8} avatar={false} />
      ) : !catalog ? (
        <View style={styles.flex}>
          <EmptyState
            icon="inventory"
            title={t('fiche.productsFailed')}
            actionLabel={t('fiche.retry')}
            onAction={() => void session?.reloadCatalog()}
          />
        </View>
      ) : products.length === 0 ? (
        <View style={styles.flex}>
          <EmptyState
            icon="inventory"
            title={t('fiche.noProfessionalProducts')}
            subtitle={t('fiche.noProfessionalProductsHint')}
          />
        </View>
      ) : (
        <>
          {search !== null ? (
            <View style={styles.filters}>
              <TextInput
                autoFocus
                value={search}
                onChangeText={setSearch}
                placeholder={t('fiche.searchProductPlaceholder')}
                placeholderTextColor={theme.muted}
                accessibilityLabel={t('fiche.searchProductPlaceholder')}
                autoCorrect={false}
                clearButtonMode="while-editing"
                style={[styles.search, { color: theme.text, backgroundColor: theme.field }]}
              />
            </View>
          ) : sections.length > 1 && section ? (
            <View style={styles.filters}>
              <ChipTabs items={sections} selected={section.key} onSelect={setSectionKey} />
            </View>
          ) : null}
          <ScrollView
            key={query ? 'search' : section?.key}
            style={{ backgroundColor: theme.surface }}
            contentContainerStyle={styles.list}>
            {shown.length > 0 ? (
              shown.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  selected={selectedIds.has(product.id)}
                  onPress={() => toggleProduct(product)}
                />
              ))
            ) : (
              <EmptyState compact title={t('fiche.noSearchResults', { query })} />
            )}
          </ScrollView>
        </>
      )}

      <ActionFooter label={t('fiche.doneEditing')} onPress={() => router.back()}>
        {lines.length > 0 ? (
          <Text style={[styles.count, { color: theme.text }]}>{t('fiche.lineProductCount', { count: lines.length })}</Text>
        ) : null}
      </ActionFooter>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 },
  headerButton: { width: 44, height: 44, alignItems: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 28, lineHeight: 36, fontWeight: '700', letterSpacing: -0.6 },
  filters: { paddingTop: 4, paddingBottom: 12 },
  search: { height: 48, fontSize: 16, borderRadius: Design.controlRadius, paddingHorizontal: 14, marginHorizontal: Design.screenPadding },
  list: { flexGrow: 1, padding: Design.screenPadding, gap: 10 },
  card: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 12,
    borderWidth: 2,
    borderRadius: 16,
    borderCurve: 'continuous',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  name: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  meta: { fontSize: 14, lineHeight: 20, marginTop: 2 },
  mark: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  count: { fontSize: 18, fontWeight: '700' },
});
