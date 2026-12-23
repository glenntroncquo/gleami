import * as Haptics from 'expo-haptics';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { DeviceEventEmitter, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { BarcodeCamera, CameraButton, useBarcodeCamera } from '@/components/barcode-camera';

/**
 * Shared full-screen barcode scanner, presented modally (see app/_layout.tsx).
 * Any screen can push this with an `event` name of its own; it emits
 * `{ code }` on the first successful scan and pops itself, mirroring the
 * date-time-picker's DeviceEventEmitter handoff pattern.
 * Scanning many products in a row happens in app/stock/scan.tsx.
 */
export default function BarcodeScannerScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { event, title } = useLocalSearchParams<{ event: string; title?: string }>();
  const insets = useSafeAreaInsets();
  const camera = useBarcodeCamera();
  const hasScannedRef = React.useRef(false);

  const handleCode = (code: string) => {
    if (hasScannedRef.current) return;
    hasScannedRef.current = true;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    DeviceEventEmitter.emit(event, { code });
    router.back();
  };

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false, presentation: 'fullScreenModal' }} />
      {/* Matches the native Camera app: full-bleed capture surface with no status bar. */}
      <StatusBar hidden style="light" animated />

      <BarcodeCamera camera={camera} onCode={handleCode} />

      <View style={styles.overlay} pointerEvents="box-none">
        <View style={[styles.topBar, { paddingTop: insets.top + 12 }]}>
          <CameraButton icon="close" label={t('common.close')} onPress={() => router.back()} />
          {title ? <Text style={styles.title}>{title}</Text> : null}
          {camera.granted ? (
            <CameraButton icon="flash" label={t('barcodeScanner.torch')} active={camera.torchOn} onPress={camera.toggleTorch} />
          ) : (
            <View style={styles.spacer} />
          )}
        </View>

        {camera.granted ? (
          <View style={[styles.frameWrap, { paddingBottom: insets.bottom + 60 }]} pointerEvents="none">
            <View style={styles.frame} />
            <Text style={styles.hint}>{t('barcodeScanner.hint')}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'space-between',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  spacer: { width: 44 },
  title: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  frameWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  frame: {
    width: 260,
    height: 160,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: '#ffffff',
  },
  hint: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '500',
    textAlign: 'center',
    paddingHorizontal: 32,
  },
});
