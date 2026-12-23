import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { DetailSkeleton } from '@/components/content-skeletons';
import { EmptyState } from '@/components/empty-state';
import { ScreenScrollView as ScrollView } from '@/components/screen-scroll-view';
import { Button, ErrorBanner, FormFooter, ListGroup, ListRow, SectionHeader, useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import { useAuth } from '@/contexts/auth-context';
import { fetchSale } from '@/lib/api/orders';
import { isRefunded, parseTimestamp, paymentAmount, type Sale } from '@/lib/sales';
import { formatEuro, formatSaleMoment, saleClientName, saleItemName } from '@/lib/sales-format';

export default function OrderDetailScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { companyId, hasPermission } = useAuth();

  const [sale, setSale] = React.useState<Sale | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Runs again after checkout closes, so a payment shows straight away.
  useFocusEffect(
    React.useCallback(() => {
      if (!id || !companyId) {
        setLoading(false);
        return;
      }
      let active = true;
      fetchSale(companyId, id)
        .then((value) => {
          if (!active) return;
          setSale(value);
          setError(value ? null : t('order.failedToLoad'));
        })
        .catch(() => {
          if (active) setError(t('order.failedToLoad'));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }, [id, companyId, t])
  );

  const client = sale?.order.client;
  const name = sale ? saleClientName(sale) : '';
  const appointmentId = sale?.appointmentId;
  const canPay = !!sale && sale.open > 0 && !!appointmentId && hasPermission('pos:manage');
  const numbers = sale?.orders.map((order) => order.order_number).filter(Boolean).join(', ');

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: theme.background }]} edges={['left', 'right', 'bottom']}>
      <Stack.Screen options={{ headerShown: true, title: t('order.detailTitle') }} />

      {error ? (
        <View style={styles.error}>
          <ErrorBanner message={error} />
        </View>
      ) : null}

      {loading ? (
        <DetailSkeleton />
      ) : !sale ? null : (
        <>
          <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
            <View style={styles.summary}>
              <Text style={[styles.total, styles.tabular, { color: theme.text }]} adjustsFontSizeToFit numberOfLines={1}>{formatEuro(sale.bill)}</Text>
              <Text style={[styles.status, { color: sale.open > 0 ? theme.warning : theme.muted }]}>
                {sale.open > 0 ? t('order.stillOpen', { amount: formatEuro(sale.open) }) : t(`order.status.${sale.status}`)}
              </Text>
            </View>

            <ListGroup>
              <ListRow
                title={name}
                subtitle={formatSaleMoment(sale.soldAt)}
                onPress={client ? () => router.push({ pathname: '/client/[id]', params: { id: client.id } }) : undefined}
              />
            </ListGroup>

            <View>
              <SectionHeader title={t('order.items')} />
              <ListGroup inset={16}>
                {sale.items.map((item) => (
                  <AmountRow
                    key={item.id}
                    label={saleItemName(item)}
                    suffix={Math.abs(item.quantity ?? 1) !== 1 ? ` × ${item.quantity}` : undefined}
                    meta={item.discount_amount ? t('order.discount', { amount: formatEuro(item.discount_amount) }) : undefined}
                    amount={item.total ?? (item.unit_price ?? 0) * (item.quantity ?? 1)}
                  />
                ))}
                <AmountRow label={t('checkout.total')} amount={sale.bill} strong />
              </ListGroup>
            </View>

            {sale.status === 'return' ? null : (
              <View>
                <SectionHeader title={t('order.payments')} />
                {sale.payments.length === 0 && sale.open <= 0 ? (
                  <EmptyState compact title={t('order.noPayments')} style={styles.noPayments} />
                ) : (
                  <ListGroup inset={16}>
                    {sale.payments.map((payment) => (
                      <AmountRow
                        key={payment.id}
                        label={payment.payment_method ? t(`checkout.paymentTypes.${payment.payment_method}`, { defaultValue: payment.payment_method }) : '—'}
                        meta={[
                          isRefunded(payment) ? t('order.status.refunded') : null,
                          payment.paid_at ? formatSaleMoment(parseTimestamp(payment.paid_at)) : null,
                        ].filter(Boolean).join(' · ')}
                        amount={paymentAmount(payment)}
                      />
                    ))}
                    {sale.open > 0 ? <AmountRow label={t('order.open')} amount={sale.open} color={theme.warning} strong /> : null}
                  </ListGroup>
                )}
              </View>
            )}

            {numbers ? <Text selectable style={[styles.number, { color: theme.muted }]}>{numbers}</Text> : null}
          </ScrollView>

          {canPay ? (
            <FormFooter>
              <Button
                label={t('order.payAmount', { amount: formatEuro(sale.open) })}
                onPress={() => router.push({ pathname: '/checkout/[appointmentId]', params: { appointmentId } })}
              />
            </FormFooter>
          ) : null}
        </>
      )}
    </SafeAreaView>
  );
}

function AmountRow({ label, suffix, meta, amount, color, strong }: {
  label: string;
  suffix?: string;
  meta?: string;
  amount: number;
  color?: string;
  strong?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, strong && styles.strong, { color: color ?? theme.text }]}>
          {label}
          {suffix ? <Text style={{ color: theme.muted }}>{suffix}</Text> : null}
        </Text>
        {meta ? <Text style={[styles.rowMeta, { color: theme.muted }]}>{meta}</Text> : null}
      </View>
      <Text style={[styles.rowLabel, styles.strong, styles.tabular, { color: color ?? theme.text }]}>{formatEuro(amount)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  error: { paddingHorizontal: Design.screenPadding, paddingTop: 12 },
  content: { paddingHorizontal: Design.screenPadding, paddingTop: 12, paddingBottom: 32, gap: 24 },
  summary: { gap: 2, paddingHorizontal: 4 },
  total: { fontSize: 38, lineHeight: 46, fontWeight: '700', letterSpacing: -0.8 },
  status: { fontSize: 15, fontWeight: '600' },
  tabular: { fontVariant: ['tabular-nums'] },
  row: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingVertical: 12 },
  rowText: { flex: 1, gap: 2 },
  rowLabel: { fontSize: 15, lineHeight: 20 },
  rowMeta: { fontSize: 13 },
  strong: { fontWeight: '600' },
  noPayments: { paddingHorizontal: 4 },
  number: { fontSize: 13, textAlign: 'center' },
});
