import * as Haptics from 'expo-haptics';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { Alert, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { AppIcon } from '@/components/app-icon';
import { RowListSkeleton } from '@/components/content-skeletons';
import { EmptyState } from '@/components/empty-state';
import { ScreenScrollView as ScrollView } from '@/components/screen-scroll-view';
import { Button, FormFooter, ListGroup, ListRow, ScreenTitle, useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import { findOpenFiche, useFicheSnapshot } from '@/hooks/use-fiche-session';
import type { CatalogProductOption } from '@/lib/api/treatment-fiche';
import { groupProductsByLine, lineHasDetails } from '@/lib/fiche-draft';

const NO_LINE = 'no-line';

export default function FicheProductPickerScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { appointmentId } = useLocalSearchParams<{ appointmentId: string }>();
  const theme = useTheme();
  const [session] = React.useState(() => findOpenFiche(appointmentId));
  const { catalog, catalogFailed, lines } = useFicheSnapshot(session);
  const [searchTerm, setSearchTerm] = React.useState('');
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  const products = catalog ?? [];
  const searching = searchTerm.trim().length > 0;
  const groups = groupProductsByLine(products, searchTerm);
  const hasLines = products.some((product) => product.product_line?.name);
  const usedIds = new Set(lines.map((line) => line.productId));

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

  const rows = groups.flatMap((group) => {
    const groupId = group.id ?? NO_LINE;
    const expanded = searching || !hasLines || expandedId === groupId;
    const usedCount = group.products.filter((product) => usedIds.has(product.id)).length;
    const header = hasLines ? (
      <ListRow
        key={groupId}
        title={group.name ?? t('fiche.noLine')}
        subtitle={
          usedCount > 0
            ? t('fiche.lineSelectedCount', { count: usedCount, total: group.products.length })
            : t('fiche.lineProductCount', { count: group.products.length })
        }
        chevron={false}
        expanded={expanded}
        trailing={
          searching ? null : (
            <AppIcon name={expanded ? 'arrowUp' : 'expandMore'} size={18} color={usedCount > 0 ? theme.tint : theme.muted} />
          )
        }
        onPress={searching ? undefined : () => setExpandedId(expanded ? null : groupId)}
      />
    ) : null;
    const items = expanded
      ? group.products.map((product) => {
          const used = usedIds.has(product.id);
          return (
            <ListRow
              key={product.id}
              title={product.name || t('fiche.product')}
              leading={hasLines ? <View style={styles.indent} /> : undefined}
              chevron={false}
              selected={used}
              trailing={used ? null : <AppIcon name="add" size={18} color={theme.muted} />}
              onPress={() => toggleProduct(product)}
            />
          );
        })
      : [];
    return [header, ...items];
  });

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: theme.background }]} edges={['left', 'right', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      {!catalog && !catalogFailed ? (
        <RowListSkeleton count={8} avatar={false} />
      ) : !catalog ? (
        <EmptyState
          icon="inventory"
          title={t('fiche.productsFailed')}
          actionLabel={t('fiche.retry')}
          onAction={() => void session?.reloadCatalog()}
        />
      ) : products.length === 0 ? (
        <EmptyState
          icon="inventory"
          title={t('fiche.noProfessionalProducts')}
          subtitle={t('fiche.noProfessionalProductsHint')}
        />
      ) : (
        <>
          {/* Must stay the first child: iOS stretches a scroll view that comes first over the whole sheet, behind the footer. */}
          <View collapsable={false} style={styles.top}>
            <ScreenTitle title={t('fiche.selectProducts')} />
            <View style={[styles.search, { borderColor: theme.border, backgroundColor: theme.card }]}>
              <AppIcon name="search" size={18} color={theme.muted} />
              <TextInput
                style={[styles.searchInput, { color: theme.text }]}
                placeholder={t('fiche.searchProductPlaceholder')}
                placeholderTextColor={theme.muted}
                value={searchTerm}
                onChangeText={setSearchTerm}
                autoCorrect={false}
                clearButtonMode="while-editing"
                accessibilityLabel={t('fiche.searchProductPlaceholder')}
              />
            </View>
          </View>
          <ScrollView style={styles.list} contentContainerStyle={styles.scrollContent}>
            {rows.length > 0 ? (
              <ListGroup inset={16}>{rows}</ListGroup>
            ) : (
              <EmptyState compact title={t('fiche.noSearchResults', { query: searchTerm.trim() })} />
            )}
          </ScrollView>
        </>
      )}
      <FormFooter>
        <Button
          label={lines.length > 0 ? t('fiche.doneWithCount', { count: lines.length }) : t('fiche.doneEditing')}
          onPress={() => router.back()}
        />
      </FormFooter>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  top: { paddingHorizontal: Design.screenPadding, paddingTop: 24, paddingBottom: 16, gap: 16 },
  list: { flex: 1 },
  scrollContent: { paddingHorizontal: Design.screenPadding, paddingBottom: 32 },
  search: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: Design.controlRadius,
    paddingHorizontal: 14,
  },
  searchInput: { flex: 1, fontSize: 16, paddingVertical: 12 },
  indent: { width: 8 },
});
