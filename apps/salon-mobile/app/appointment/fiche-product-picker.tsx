import { ScreenScrollView as ScrollView } from '@/components/screen-scroll-view';
import { AppIcon } from '@/components/app-icon';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { DeviceEventEmitter, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { RowListSkeleton } from '@/components/content-skeletons';
import { EmptyState } from '@/components/empty-state';
import { ListGroup, ListRow, ScreenTitle, useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import { fetchFicheCatalogProducts, type CatalogProductOption } from '@/lib/api/treatment-fiche';
import { FICHE_DRAFT_EVENTS, getFicheDraftLineCount } from '@/lib/fiche-draft';

export default function FicheProductPickerScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { companyId } = useLocalSearchParams<{ companyId: string }>();
  const theme = useTheme();
  const [products, setProducts] = React.useState<CatalogProductOption[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [searchTerm, setSearchTerm] = React.useState('');

  React.useEffect(() => {
    if (!companyId) return;
    fetchFicheCatalogProducts(companyId)
      .then(setProducts)
      .catch(() => setProducts([]))
      .finally(() => setLoading(false));
  }, [companyId]);

  const filtered = products.filter((product) =>
    (product.name ?? '').toLowerCase().includes(searchTerm.trim().toLowerCase()),
  );

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: theme.background }]} edges={['left', 'right', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      {loading ? (
        <RowListSkeleton count={8} />
      ) : products.length === 0 ? (
        <EmptyState icon="gridView" title={t('fiche.noProfessionalProducts')} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic">
          <ScreenTitle title={t('fiche.selectProduct')} />
          <View style={[styles.search, { borderColor: theme.border, backgroundColor: theme.card }]}>
            <AppIcon name="search" size={18} color={theme.muted} />
            <TextInput
              style={[styles.searchInput, { color: theme.text }]}
              placeholder={t('fiche.searchProductPlaceholder')}
              placeholderTextColor={theme.muted}
              value={searchTerm}
              onChangeText={setSearchTerm}
              accessibilityLabel={t('fiche.searchProductPlaceholder')}
            />
          </View>
          {filtered.length > 0 ? (
            <ListGroup>
              {filtered.map((product) => (
                <ListRow
                  key={product.id}
                  title={product.name || t('fiche.product')}
                  chevron={false}
                  trailing={<AppIcon name="add" size={18} color={theme.muted} />}
                  onPress={() => {
                    DeviceEventEmitter.emit(FICHE_DRAFT_EVENTS.addProduct, {
                      productId: product.id,
                      productName: product.name || '',
                    });
                    router.replace({
                      pathname: '/appointment/fiche-line',
                      params: { index: String(Math.max(getFicheDraftLineCount() - 1, 0)) },
                    });
                  }}
                />
              ))}
            </ListGroup>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  scrollContent: { paddingHorizontal: Design.screenPadding, paddingTop: 24, paddingBottom: 32, gap: 16 },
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
});
