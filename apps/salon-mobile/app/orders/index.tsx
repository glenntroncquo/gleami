import { Stack, useFocusEffect, useRouter } from 'expo-router';
import React from 'react';
import { ActivityIndicator, RefreshControl, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { AppIcon } from '@/components/app-icon';
import { RowListSkeleton } from '@/components/content-skeletons';
import { EmptyState } from '@/components/empty-state';
import { Pressable } from '@/components/pressable-scale';
import { ErrorBanner, ListRow, useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import { useAuth } from '@/contexts/auth-context';
import { useLocation } from '@/contexts/location-context';
import { fetchOpenSales, fetchSalesPage, SALES_PAGE_SIZE } from '@/lib/api/orders';
import { groupSalesByDay, type Sale } from '@/lib/sales';
import { formatClockTime, formatEuro, formatSaleDay, saleClientName, saleItemName } from '@/lib/sales-format';

const FILTERS = ['all', 'open', 'paid'] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_LABEL: Record<Filter, string> = { all: 'order.filterAll', open: 'order.filterOpen', paid: 'order.filterPaid' };

/** With a filter on, a page can add few or no rows, so keep loading until the screen is full. */
const MIN_ROWS = 12;

type Feed = { sales: Sale[]; rowCount: number; hasMore: boolean; oldest: Date | null };
const EMPTY_FEED: Feed = { sales: [], rowCount: 0, hasMore: false, oldest: null };

function matchesSearch(sale: Sale, search: string) {
  const name = saleClientName(sale).toLowerCase();
  return search.toLowerCase().split(/\s+/).every((word) => name.includes(word));
}

export default function OrdersListScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { companyId } = useAuth();
  const { locationId, loading: locationLoading } = useLocation();

  const [filter, setFilter] = React.useState<Filter>('all');
  const [searchTerm, setSearchTerm] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [feed, setFeed] = React.useState<Feed>(EMPTY_FEED);
  const [openSales, setOpenSales] = React.useState<Sale[] | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // A newer load makes every earlier response stale.
  const request = React.useRef(0);
  const loaded = React.useRef({ scope: '', rows: 0 });

  React.useEffect(() => {
    const timer = setTimeout(() => setSearch(searchTerm.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const load = React.useCallback(async () => {
    if (locationLoading) return;
    const current = ++request.current;
    setLoadingMore(false);
    if (!companyId || !locationId) {
      setFeed(EMPTY_FEED);
      setOpenSales(null);
      setLoading(false);
      return;
    }
    const scope = `${companyId}:${locationId}:${search}`;
    const sameScope = loaded.current.scope === scope;
    if (!sameScope) setLoading(true);
    try {
      const [page, open] = await Promise.all([
        // Coming back from an order reloads everything already on screen, so the list keeps its place.
        fetchSalesPage({ companyId, locationId, search, limit: Math.max(SALES_PAGE_SIZE, sameScope ? loaded.current.rows : 0) }),
        fetchOpenSales(companyId, locationId),
      ]);
      if (current !== request.current) return;
      loaded.current = { scope, rows: page.rowCount };
      setFeed(page);
      setOpenSales(open);
      setError(null);
    } catch {
      if (current !== request.current) return;
      if (!sameScope) {
        loaded.current = { scope: '', rows: 0 };
        setFeed(EMPTY_FEED);
        setOpenSales(null);
      }
      setError(t('order.failedToLoad'));
    } finally {
      if (current === request.current) setLoading(false);
    }
  }, [companyId, locationId, locationLoading, search, t]);

  useFocusEffect(
    React.useCallback(() => {
      load();
    }, [load])
  );

  const loadMore = React.useCallback(async () => {
    if (!companyId || !locationId || !feed.hasMore || loading || loadingMore || error) return;
    const current = request.current;
    setLoadingMore(true);
    try {
      const page = await fetchSalesPage({ companyId, locationId, search, offset: feed.rowCount });
      if (current !== request.current) return;
      const rowCount = feed.rowCount + page.rowCount;
      loaded.current.rows = rowCount;
      setFeed((prev) => {
        // An order created meanwhile shifts the pages by one row, so a bill can come back twice.
        const known = new Set(prev.sales.map((sale) => sale.key));
        return {
          sales: [...prev.sales, ...page.sales.filter((sale) => !known.has(sale.key))].sort((a, b) => b.soldAt.getTime() - a.soldAt.getTime()),
          rowCount,
          hasMore: page.hasMore,
          oldest: page.oldest ?? prev.oldest,
        };
      });
    } catch {
      if (current === request.current) setError(t('order.failedToLoad'));
    } finally {
      if (current === request.current) setLoadingMore(false);
    }
  }, [companyId, locationId, search, feed.hasMore, feed.rowCount, loading, loadingMore, error, t]);

  const visible = React.useMemo(() => {
    if (filter === 'open') return search ? (openSales ?? []).filter((sale) => matchesSearch(sale, search)) : openSales ?? [];
    return filter === 'paid' ? feed.sales.filter((sale) => sale.status === 'paid') : feed.sales;
  }, [filter, search, openSales, feed.sales]);

  const canLoadMore = filter !== 'open' && feed.hasMore;
  React.useEffect(() => {
    if (canLoadMore && visible.length < MIN_ROWS) loadMore();
  }, [canLoadMore, visible.length, loadMore]);

  const days = React.useMemo(() => groupSalesByDay(visible, feed.hasMore ? feed.oldest : null), [visible, feed.hasMore, feed.oldest]);
  // A day total only means something when every sale of that day is in the list.
  const showTotals = filter === 'all' && !search;

  const handleRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const busy = loading || locationLoading;
  const ready = !!companyId && !!locationId;

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: theme.background }]} edges={['left', 'right', 'bottom']}>
      <Stack.Screen options={{ headerShown: true, title: t('order.title') }} />

      {ready ? (
        <View style={styles.controls}>
          <View style={[styles.search, { backgroundColor: theme.field }]}>
            <AppIcon name="search" size={18} color={theme.muted} />
            <TextInput
              style={[styles.searchInput, { color: theme.text }]}
              placeholder={t('order.searchPlaceholder')}
              accessibilityLabel={t('order.searchPlaceholder')}
              placeholderTextColor={theme.muted}
              value={searchTerm}
              onChangeText={setSearchTerm}
              autoCorrect={false}
              clearButtonMode="while-editing"
              returnKeyType="search"
            />
          </View>
          <View style={styles.filters}>
            {FILTERS.map((value) => {
              const selected = filter === value;
              const count = value === 'open' && openSales?.length ? ` ${openSales.length}` : '';
              return (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  hitSlop={{ top: 4, bottom: 4 }}
                  onPress={() => setFilter(value)}
                  style={[styles.filter, { backgroundColor: selected ? theme.text : theme.field }]}>
                  <Text style={[styles.filterText, { color: selected ? theme.background : theme.text }]}>{`${t(FILTER_LABEL[value])}${count}`}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {error ? (
        <View style={styles.error}>
          <ErrorBanner message={error} />
        </View>
      ) : null}

      {busy ? (
        <RowListSkeleton avatar={false} style={styles.skeleton} />
      ) : !ready ? (
        <EmptyState icon="pointOfSale" title={t(companyId ? 'calendar.noLocation' : 'calendar.noCompany')} />
      ) : (
        <SectionList
          key={filter}
          sections={days}
          keyExtractor={(sale) => sale.key}
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
          contentContainerStyle={[styles.list, days.length === 0 && styles.listEmpty]}
          onEndReached={canLoadMore ? loadMore : undefined}
          onEndReachedThreshold={0.5}
          ItemSeparatorComponent={() => <View style={[styles.separator, { backgroundColor: theme.separator }]} />}
          renderSectionHeader={({ section }) => (
            <View style={styles.dayHeader}>
              <Text accessibilityRole="header" style={[styles.dayText, { color: theme.muted }]}>{formatSaleDay(section.date)}</Text>
              {showTotals && section.total != null ? (
                <Text style={[styles.dayText, styles.amountText, { color: theme.muted }]}>{formatEuro(section.total)}</Text>
              ) : null}
            </View>
          )}
          renderItem={({ item }) => <SaleRow sale={item} />}
          ListEmptyComponent={
            error || canLoadMore ? null : search ? (
              <EmptyState icon="search" title={t('order.noResults')} />
            ) : filter === 'open' ? (
              <EmptyState icon="check" title={t('order.noOpen')} subtitle={t('order.noOpenHint')} />
            ) : (
              <EmptyState icon="pointOfSale" title={t('order.noOrders')} subtitle={t('order.noOrdersHint')} />
            )
          }
          ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.more} color={theme.muted} /> : null}
        />
      )}
    </SafeAreaView>
  );
}

function SaleRow({ sale }: { sale: Sale }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();

  const items = [...new Set(sale.items.map((item) => saleItemName(item, false)))].join(', ');
  const methods = [...new Set(sale.payments.map((payment) => payment.payment_method).filter((method): method is string => !!method))];
  const owed = sale.status === 'partial' || sale.status === 'unpaid';
  const state =
    sale.status === 'partial'
      ? t('order.openAmount', { amount: formatEuro(sale.open) })
      : sale.status === 'paid' && methods.length > 0
        ? methods.map((method) => t(`checkout.paymentTypes.${method}`, { defaultValue: method })).join(', ')
        : t(`order.status.${sale.status}`);

  return (
    <ListRow
      title={saleClientName(sale)}
      subtitle={[formatClockTime(sale.soldAt), items].filter(Boolean).join(' · ')}
      chevron={false}
      trailing={
        <View style={styles.trailing}>
          <Text style={[styles.amount, styles.amountText, { color: theme.text }]}>{formatEuro(sale.bill)}</Text>
          <Text style={[styles.state, owed && styles.owed, { color: owed ? theme.warning : theme.muted }]} numberOfLines={1}>{state}</Text>
        </View>
      }
      onPress={() => router.push({ pathname: '/orders/[id]', params: { id: sale.order.id } })}
    />
  );
}

// ListRow brings its own horizontal padding, so the list only adds the rest.
const ROW_INSET = 16;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  controls: { paddingHorizontal: Design.screenPadding, paddingTop: 8, paddingBottom: 4, gap: 12 },
  search: { height: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderRadius: Design.controlRadius },
  searchInput: { flex: 1, height: '100%', fontSize: 16 },
  filters: { flexDirection: 'row', gap: 8 },
  filter: { minHeight: 36, borderRadius: Design.pillRadius, paddingHorizontal: 14 },
  filterText: { fontSize: 14, fontWeight: '600' },
  error: { paddingHorizontal: Design.screenPadding, paddingTop: 8 },
  skeleton: { paddingHorizontal: Design.screenPadding },
  list: { paddingHorizontal: Design.screenPadding - ROW_INSET, paddingBottom: 24 },
  listEmpty: { flexGrow: 1 },
  separator: { height: StyleSheet.hairlineWidth, marginHorizontal: ROW_INSET },
  dayHeader: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingHorizontal: ROW_INSET, paddingTop: 18, paddingBottom: 2 },
  dayText: { fontSize: 14, fontWeight: '600' },
  amountText: { fontVariant: ['tabular-nums'] },
  trailing: { alignItems: 'flex-end', gap: 2, maxWidth: '50%' },
  amount: { fontSize: 15.5, lineHeight: 21, fontWeight: '600' },
  state: { fontSize: 13 },
  owed: { fontWeight: '600' },
  more: { paddingVertical: 16 },
});
