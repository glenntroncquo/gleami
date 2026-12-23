import * as Haptics from 'expo-haptics';
import { useIsFocused, usePathname, usePreventRemove, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { ActivityIndicator, Alert, DeviceEventEmitter, Keyboard, Platform, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { AppIcon, type AppIconName } from '@/components/app-icon';
import { BarcodeCamera, CameraButton, useBarcodeCamera } from '@/components/barcode-camera';
import { EmptyState } from '@/components/empty-state';
import { Pressable } from '@/components/pressable-scale';
import { ScreenScrollView } from '@/components/screen-scroll-view';
import { Button, ErrorBanner, FormFooter, FormScreen, ListGroup, ListRow, useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';
import { useAuth } from '@/contexts/auth-context';
import { useLocation } from '@/contexts/location-context';
import { findCountVariant, loadCountCatalog, type CountItem, type StocktakeMode } from '@/lib/api/stock';
import {
  addScan,
  createScanGate,
  formatQuantity,
  resolveUnknown,
  roundQuantity,
  scannedUnits,
  stockAfter,
  STOCK_LINK_EVENT,
  STOCK_SAVED_EVENT,
  type ScanLine,
  type StockLinkResult,
} from '@/lib/stock-scan';
import {
  addCatalogItem,
  restoreLine,
  setCatalogItems,
  startStockScan,
  updateLines,
  updateStockScan,
  useStockScan,
} from '@/lib/stock-scan-session';

function parseQuantity(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  const value = Number(normalized);
  return normalized && Number.isFinite(value) && value >= 0 ? roundQuantity(value) : null;
}

const buzz = (type: 'Success' | 'Warning' | 'Error') => void Haptics.notificationAsync(Haptics.NotificationFeedbackType[type]);

export default function StockScanScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { companyId } = useAuth();
  const { locationId } = useLocation();

  if (!companyId || !locationId) {
    return (
      <View style={[styles.flex, { backgroundColor: theme.background, paddingTop: Platform.OS === 'ios' ? insets.top : 0 }]}>
        <FormScreen closable>
          <EmptyState icon="inventory" title={t('stockScan.noLocation')} />
        </FormScreen>
      </View>
    );
  }
  // Stock belongs to one location, so another location starts a new scan.
  return <StockScan key={locationId} companyId={companyId} locationId={locationId} />;
}

function StockScan({ companyId, locationId }: { companyId: string; locationId: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const pathname = usePathname();

  // Runs before the session is read, so an earlier scan never shows.
  React.useState(startStockScan);
  const { mode, lines, catalog } = useStockScan();
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [typing, setTyping] = React.useState(false);
  // On, holding the camera on a barcode keeps counting it. Off, every scan waits for a tap.
  const [continuous, setContinuous] = React.useState(false);
  const [waiting, setWaiting] = React.useState(false);
  const [finished, setFinished] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [gate] = React.useState(() => createScanGate());
  const variantByCode = React.useRef(new Map<string, string>());

  const load = React.useCallback(async () => {
    setError(null);
    try {
      setCatalogItems(await loadCountCatalog({ companyId, locationId }));
    } catch {
      setError(t('stockScan.failedToStart'));
    }
  }, [companyId, locationId, t]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const disablePrevention = usePreventRemove(lines.length > 0 && !finished, ({ repeat }) => {
    Alert.alert(t('stockScan.leaveTitle'), t('stockScan.leaveMessage'), [
      { text: t('stockScan.keepScanning'), style: 'cancel' },
      {
        text: t('stockScan.leaveConfirm'),
        style: 'destructive',
        onPress: () => {
          setFinished(true);
          repeat();
        },
      },
    ]);
  });

  React.useEffect(() => {
    const subscription = DeviceEventEmitter.addListener(STOCK_SAVED_EVENT, () => {
      setFinished(true);
      disablePrevention();
      // Closes the check and the camera in one movement.
      router.dismissTo('/products');
    });
    return () => subscription.remove();
  }, [disablePrevention, router]);

  const scanning = focused && !typing && !!catalog;
  React.useEffect(() => {
    if (scanning) gate.resume(Date.now());
  }, [gate, scanning]);

  /** Products made during this scan are not in the list that was loaded at the start. */
  const ensureItem = async (variantId: string): Promise<boolean> => {
    if (catalog?.has(variantId)) return true;
    const [item] = await loadCountCatalog({ companyId, locationId, variantId });
    if (!item) return false;
    addCatalogItem(item);
    return true;
  };

  const handleCode = async (code: string) => {
    if (!scanning || !gate.accept(code, Date.now(), continuous)) return;
    if (!continuous) setWaiting(true);
    try {
      const variantId = variantByCode.current.get(code) ?? (await findCountVariant(companyId, code))?.id ?? null;
      if (variantId) {
        if (!(await ensureItem(variantId))) {
          buzz('Error');
          setError(t('stockScan.notTracked'));
          return;
        }
        variantByCode.current.set(code, variantId);
      }
      updateLines((current) => addScan(current, { code, variantId }));
      setActiveId(variantId ?? `unknown:${code}`);
      setError(null);
      buzz(variantId ? 'Success' : 'Warning');
    } catch {
      buzz('Error');
      setError(t('stockScan.failedToScan'));
    }
  };

  const openLink = (line: ScanLine) => {
    if (line.code) router.push({ pathname: '/stock/link-product', params: { code: line.code, count: String(line.quantity) } });
  };

  React.useEffect(() => {
    const subscription = DeviceEventEmitter.addListener(STOCK_LINK_EVENT, ({ code, item }: StockLinkResult) => {
      if (!item) {
        updateLines((current) => current.map((line) => (!line.variantId && line.code === code ? { ...line, skipped: true } : line)));
        return;
      }
      variantByCode.current.set(code, item.variantId);
      addCatalogItem(item);
      updateLines((current) => resolveUnknown(current, code, item.variantId));
      setActiveId(item.variantId);
    });
    return () => subscription.remove();
  }, []);

  const nextScan = () => {
    Keyboard.dismiss();
    gate.release();
    setWaiting(false);
  };

  const setQuantity = (id: string, quantity: number) =>
    updateLines((current) => current.map((line) => (line.id === id ? { ...line, quantity } : line)));
  const removeLine = (id: string) => updateLines((current) => current.filter((line) => line.id !== id));

  const openReview = () => {
    if (!focused) return;
    Keyboard.dismiss();
    setError(null);
    router.push('/stock/review');
  };

  const active = lines.find((line) => line.id === activeId) ?? lines[0];
  const units = scannedUnits(lines);
  // Stays on behind pages that slide over it, so it never turns black mid-transition. Only another camera needs it off.
  const cameraVisible = pathname !== '/barcode-scanner';

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <StatusBar style="light" />
      <CameraPane
        mode={mode}
        onMode={(next) => updateStockScan(() => ({ mode: next }))}
        active={cameraVisible}
        paused={typing || waiting}
        onResume={nextScan}
        continuous={continuous}
        onContinuous={(on) => {
          setContinuous(on);
          nextScan();
        }}
        ready={!!catalog || !!error}
        onCode={(code) => void handleCode(code)}
        onClose={() => router.back()}
      />

      <ScreenScrollView style={styles.flex} contentContainerStyle={styles.scanBody}>
        <ErrorBanner message={error} />
        {!catalog && error ? <Button label={t('stockScan.retry')} variant="secondary" onPress={() => void load()} /> : null}

        {active && catalog ? (
          <>
            <ActiveCard
              key={active.id}
              line={active}
              item={active.variantId ? catalog.get(active.variantId) : undefined}
              mode={mode}
              onQuantity={(quantity) => setQuantity(active.id, quantity)}
              onRemove={() => removeLine(active.id)}
              onTyping={setTyping}
              onLink={() => openLink(active)}
              onRestore={() => restoreLine(active.id)}
            />
            {lines.length > 1 ? (
              <ListGroup inset={16}>
                {lines.filter((line) => line !== active).map((line) => (
                  <ScanRow
                    key={line.id}
                    line={line}
                    name={line.variantId ? catalog.get(line.variantId)?.name : null}
                    mode={mode}
                    onPress={() => (line.variantId ? setActiveId(line.id) : line.skipped ? restoreLine(line.id) : openLink(line))}
                  />
                ))}
              </ListGroup>
            ) : null}
          </>
        ) : null}
      </ScreenScrollView>

      {lines.length > 0 ? (
        <View style={{ paddingBottom: insets.bottom }}>
          <FormFooter>
            <Button
              label={units > 0 ? t('stockScan.checkUnits', { count: units }) : t('stockScan.check')}
              onPress={openReview}
            />
          </FormFooter>
        </View>
      ) : null}
    </View>
  );
}

function CameraPane({ mode, onMode, active, paused, onResume, continuous, onContinuous, ready, onCode, onClose }: {
  mode: StocktakeMode;
  onMode: (mode: StocktakeMode) => void;
  active: boolean;
  paused: boolean;
  onResume: () => void;
  continuous: boolean;
  onContinuous: (on: boolean) => void;
  ready: boolean;
  onCode: (code: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const camera = useBarcodeCamera();

  return (
    <View style={[styles.camera, { height: insets.top + Math.max(230, height * 0.3), paddingTop: insets.top + 8 }]}>
      <BarcodeCamera camera={camera} active={active} onCode={onCode} />
      {paused ? (
        <Pressable accessibilityRole="button" onPress={onResume} style={[StyleSheet.absoluteFill, styles.paused]}>
          <Text style={styles.pausedText}>{t('stockScan.resume')}</Text>
        </Pressable>
      ) : null}
      <View pointerEvents="box-none" style={[styles.cameraBar, { top: insets.top + 8 }]}>
        <CameraButton icon="close" label={t('common.close')} onPress={onClose} />
        <View accessibilityRole="tablist" accessibilityLabel={t('stockScan.mode')} style={styles.modes}>
          {(['new', 'actual'] as const).map((option) => (
            <Pressable
              key={option}
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === option }}
              onPress={() => onMode(option)}
              style={[styles.mode, mode === option && styles.modeOn]}>
              <Text style={[styles.modeText, mode === option && styles.modeTextOn]}>{t(option === 'new' ? 'stockScan.delivery' : 'stockScan.count')}</Text>
            </Pressable>
          ))}
        </View>
        {camera.granted ? (
          <View style={styles.cameraTools}>
            <CameraButton icon="repeat" label={t('stockScan.continuous')} active={continuous} onPress={() => onContinuous(!continuous)} />
            <CameraButton icon="flash" label={t('barcodeScanner.torch')} active={camera.torchOn} onPress={camera.toggleTorch} />
          </View>
        ) : (
          <View style={styles.cameraSpacer} />
        )}
      </View>
      {camera.granted && !paused ? (
        <View pointerEvents="none" style={styles.frameWrap}>
          <View style={styles.frame}>{ready ? null : <ActivityIndicator color="#ffffff" />}</View>
        </View>
      ) : null}
    </View>
  );
}

/** What was scanned last, or tapped in the list: the only place where the number can change. */
function ActiveCard({ line, item, mode, onQuantity, onRemove, onTyping, onLink, onRestore }: {
  line: ScanLine;
  item?: CountItem;
  mode: StocktakeMode;
  onQuantity: (quantity: number) => void;
  onRemove: () => void;
  onTyping: (typing: boolean) => void;
  onLink: () => void;
  onRestore: () => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [draft, setDraft] = React.useState<string | null>(null);

  // Android's back button hides the keyboard but leaves the field focused.
  const input = React.useRef<TextInput>(null);
  React.useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidHide', () => input.current?.blur());
    return () => subscription.remove();
  }, []);

  // Scanning waits while someone types, so it has to start again if the card goes away.
  React.useEffect(() => () => onTyping(false), [onTyping]);

  if (!line.variantId) {
    return (
      <View style={[styles.card, { backgroundColor: theme.warningSurface }]}>
        <View style={styles.flex}>
          <Text style={[styles.cardTitle, { color: theme.text }]}>{t('stockScan.unknown')}</Text>
          <Text style={[styles.cardMeta, { color: theme.muted }]} numberOfLines={1}>
            {line.skipped ? t('stockScan.skipped') : t('stockScan.scannedTimes', { code: line.code, count: line.quantity })}
          </Text>
        </View>
        {line.skipped ? (
          <Button size="medium" variant="secondary" label={t('stockScan.undo')} onPress={onRestore} />
        ) : (
          <Button size="medium" label={t('stockScan.link')} onPress={onLink} />
        )}
      </View>
    );
  }

  // Counting nothing on the shelf is a real answer, receiving nothing is not.
  const lowest = mode === 'new' ? 1 : 0;
  const atLowest = line.quantity <= lowest;
  const onHand = item?.onHand ?? 0;

  return (
    <View style={[styles.card, { backgroundColor: theme.blueTint }]}>
      <View style={styles.flex}>
        <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={2}>{item?.name || t('products.unnamed')}</Text>
        <Text style={[styles.cardMeta, { color: theme.muted }]}>
          {t('stockScan.becomes', { from: formatQuantity(onHand), to: formatQuantity(stockAfter(mode, onHand, line.quantity)) })}
        </Text>
      </View>
      <View style={styles.stepper}>
        <StepButton
          icon={atLowest ? 'delete' : 'remove'}
          label={t(atLowest ? 'stockScan.remove' : 'stockScan.less')}
          onPress={() => (atLowest ? onRemove() : onQuantity(roundQuantity(Math.max(lowest, line.quantity - 1))))}
        />
        <TextInput
          ref={input}
          accessibilityLabel={t('stockScan.quantity')}
          value={draft ?? formatQuantity(line.quantity)}
          keyboardType="decimal-pad"
          returnKeyType="done"
          selectTextOnFocus
          onFocus={() => {
            setDraft(formatQuantity(line.quantity));
            onTyping(true);
          }}
          onChangeText={(value) => {
            setDraft(value);
            const quantity = parseQuantity(value);
            if (quantity != null) onQuantity(quantity);
          }}
          onBlur={() => {
            setDraft(null);
            onTyping(false);
          }}
          style={[styles.quantity, { color: theme.text }]}
        />
        <StepButton icon="add" label={t('stockScan.more')} onPress={() => onQuantity(roundQuantity(line.quantity + 1))} />
      </View>
    </View>
  );
}

function StepButton({ icon, label, onPress }: { icon: AppIconName; label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.step, { backgroundColor: theme.background }]}>
      <AppIcon name={icon} size={20} color={theme.text} />
    </Pressable>
  );
}

function ScanRow({ line, name, mode, onPress }: { line: ScanLine; name?: string | null; mode: StocktakeMode; onPress: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const value = line.variantId
    ? `${mode === 'new' ? '+' : ''}${formatQuantity(line.quantity)}`
    : t(line.skipped ? 'stockScan.undo' : 'stockScan.link');
  return (
    <ListRow
      title={line.variantId ? name || t('products.unnamed') : t('stockScan.unknown')}
      subtitle={line.variantId ? null : line.code}
      chevron={false}
      onPress={onPress}
      trailing={
        <Text style={[styles.rowValue, { color: line.variantId ? theme.text : line.skipped ? theme.muted : theme.warning }]}>{value}</Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  camera: { backgroundColor: '#000000', overflow: 'hidden' },
  cameraBar: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cameraTools: { flexDirection: 'row', gap: 8 },
  cameraSpacer: { width: 44 },
  modes: { flexDirection: 'row', borderRadius: 24, padding: 2, backgroundColor: 'rgba(0,0,0,0.5)' },
  mode: { borderRadius: 22, paddingHorizontal: 16 },
  modeOn: { backgroundColor: '#ffffff' },
  modeText: { color: '#ffffff', fontSize: 14, fontWeight: '600' },
  modeTextOn: { color: Design.colors.navy },
  paused: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.6)' },
  pausedText: { color: '#ffffff', fontSize: 16, fontWeight: '600' },
  frameWrap: { flex: 1, marginTop: 44, alignItems: 'center', justifyContent: 'center' },
  frame: { width: 230, height: 120, borderRadius: 18, borderWidth: 2, borderColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  scanBody: { padding: 16, paddingBottom: 32, gap: 14 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: Design.cardRadius, borderCurve: 'continuous', padding: 14, minHeight: 76 },
  cardTitle: { fontSize: 16, lineHeight: 21, fontWeight: '600' },
  cardMeta: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  step: { width: 44, height: 44, borderRadius: 22, alignItems: 'center' },
  quantity: { minWidth: 52, height: 44, padding: 0, fontSize: 22, fontWeight: '700', textAlign: 'center', fontVariant: ['tabular-nums'] },
  rowValue: { fontSize: 15.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
