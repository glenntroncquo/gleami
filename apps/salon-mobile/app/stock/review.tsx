import * as Haptics from 'expo-haptics';
import { useIsFocused, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { Alert, BackHandler, DeviceEventEmitter, Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { Button, ErrorBanner, FormScreen, ListGroup, ListRow, SectionHeader, SwitchRow, useTheme } from '@/components/ui';
import { useAuth } from '@/contexts/auth-context';
import { useLocation } from '@/contexts/location-context';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { applyStockCount, loadCountCatalog } from '@/lib/api/stock';
import { formatQuantity, stockChanges, unscannedInStock, STOCK_SAVED_EVENT, type StockCatalog } from '@/lib/stock-scan';
import { restoreLine, setCatalogItems, useStockScan } from '@/lib/stock-scan-session';

const NO_PRODUCTS: StockCatalog = new Map();

/** The last check before a scan changes stock. Slides over the camera (app/stock/scan.tsx). */
export default function StockReviewScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const theme = useTheme();
  const scheme = useColorScheme();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const { companyId } = useAuth();
  const { locationId } = useLocation();
  const { mode, lines, catalog, deliveryKey } = useStockScan();

  const [fresh, setFresh] = React.useState(false);
  const [zeroUnscanned, setZeroUnscanned] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // The page opens at once with what is known. Someone may have sold something since, so check again.
  React.useEffect(() => {
    if (!companyId || !locationId) return;
    let open = true;
    loadCountCatalog({ companyId, locationId })
      .then((items) => {
        if (!open) return;
        setCatalogItems(items);
        setFresh(true);
      })
      .catch(() => {
        if (open) setError(t('stockScan.failedToReview'));
      });
    return () => {
      open = false;
    };
  }, [companyId, locationId, t]);

  React.useEffect(() => {
    if (!saving || !focused) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [focused, saving]);

  const products = catalog ?? NO_PRODUCTS;
  const changes = stockChanges(lines, products, mode);
  const unknown = lines.filter((line) => !line.variantId);
  const unscanned = mode === 'actual' ? unscannedInStock(lines, products) : [];
  const zeroed = zeroUnscanned ? unscanned : [];
  const total = changes.length + zeroed.length;
  // A count that matches is finished too, even though nothing changes.
  const allCorrect = total === 0 && mode === 'actual' && lines.some((line) => line.variantId);

  const close = () => {
    if (!saving) router.back();
  };

  const toggleZero = (on: boolean) => {
    if (!on) {
      setZeroUnscanned(false);
      return;
    }
    Alert.alert(t('stockScan.zeroTitle', { count: unscanned.length }), t('stockScan.zeroMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('stockScan.zeroConfirm'), style: 'destructive', onPress: () => setZeroUnscanned(true) },
    ]);
  };

  const save = async () => {
    if (!locationId) return;
    setSaving(true);
    setError(null);
    try {
      await applyStockCount({
        locationId,
        mode,
        lines: lines.flatMap((line) => (line.variantId ? [{ variant_id: line.variantId, counted: line.quantity }] : [])),
        countUnscannedAsZero: mode === 'actual' && zeroUnscanned,
        // Trying again must never add a delivery twice. A count sets the number, so repeating it is harmless.
        idempotencyKey: mode === 'new' ? deliveryKey : null,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      DeviceEventEmitter.emit(STOCK_SAVED_EVENT);
    } catch {
      setError(t('stockScan.failedToApply'));
      setSaving(false);
    }
  };

  return (
    // FormScreen leaves out the status bar on iOS, because it usually sits in an inset card.
    <View style={[styles.page, { backgroundColor: theme.background, paddingTop: Platform.OS === 'ios' ? Math.max(insets.top - 12, 0) : 0 }]}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} animated />
      <FormScreen
        title={t('stockScan.reviewTitle')}
        subtitle={total > 0 ? t('stockScan.changes', { count: total }) : t(allCorrect ? 'stockScan.noChanges' : 'stockScan.nothingYet')}
        onClose={close}
        footer={
          <>
            <ErrorBanner message={error} />
            <Button
              label={t(allCorrect ? 'stockScan.finish' : 'stockScan.apply')}
              onPress={() => void save()}
              loading={saving}
              disabled={total === 0 && !allCorrect}
            />
          </>
        }>
        {total > 0 ? (
          <ListGroup inset={16}>
            {changes.map(({ line, item, from, to }) => <ChangeRow key={line.id} name={item.name} from={from} to={to} />)}
            {zeroed.map((item) => <ChangeRow key={item.variantId} name={item.name} from={item.onHand} to={0} />)}
          </ListGroup>
        ) : null}

        {unknown.length > 0 ? (
          <View>
            <SectionHeader title={t('stockScan.notProcessed')} />
            <ListGroup inset={16}>
              {unknown.map((line) => (
                <ListRow
                  key={line.id}
                  title={t('stockScan.unknown')}
                  subtitle={line.code}
                  chevron={false}
                  disabled={saving}
                  onPress={() =>
                    line.skipped
                      ? restoreLine(line.id)
                      : router.push({ pathname: '/stock/link-product', params: { code: line.code ?? '', count: String(line.quantity) } })
                  }
                  trailing={
                    <Text style={[styles.value, { color: line.skipped ? theme.muted : theme.warning }]}>
                      {t(line.skipped ? 'stockScan.undo' : 'stockScan.link')}
                    </Text>
                  }
                />
              ))}
            </ListGroup>
          </View>
        ) : null}

        {unscanned.length > 0 ? (
          <ListGroup>
            <SwitchRow
              title={t('stockScan.unscannedZero')}
              subtitle={t('stockScan.unscannedCount', { count: unscanned.length })}
              value={zeroUnscanned}
              onValueChange={toggleZero}
              disabled={saving || !fresh}
            />
          </ListGroup>
        ) : null}
      </FormScreen>
    </View>
  );
}

function ChangeRow({ name, from, to }: { name: string | null; from: number; to: number }) {
  const { t } = useTranslation();
  const theme = useTheme();
  return (
    <ListRow
      title={name || t('products.unnamed')}
      trailing={
        <Text style={[styles.value, { color: theme.text }]}>
          <Text style={[styles.oldValue, { color: theme.muted }]}>{formatQuantity(from)} → </Text>
          {formatQuantity(to)}
        </Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  value: { fontSize: 15.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  oldValue: { fontWeight: '400' },
});
