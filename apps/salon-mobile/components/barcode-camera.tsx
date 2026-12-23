import { CameraView, useCameraPermissions } from 'expo-camera';
import React from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { AppIcon, type AppIconName } from '@/components/app-icon';
import { Pressable } from '@/components/pressable-scale';

/** Camera permission, asked for once when the screen opens. */
export function useBarcodeCamera() {
  const [permission, requestPermission] = useCameraPermissions();
  const [torchOn, setTorchOn] = React.useState(false);

  React.useEffect(() => {
    if (permission?.status === 'undetermined' && permission.canAskAgain) void requestPermission();
  }, [permission, requestPermission]);

  return { permission, requestPermission, granted: permission?.granted ?? false, torchOn, toggleTorch: () => setTorchOn((on) => !on) };
}

/** Fills its parent. Only one camera can run at a time, so pass `active={false}` while another screen is on top. */
export function BarcodeCamera({ camera, active = true, onCode }: {
  camera: ReturnType<typeof useBarcodeCamera>;
  active?: boolean;
  onCode: (code: string) => void;
}) {
  const { t } = useTranslation();
  if (camera.granted) {
    if (!active) return null;
    return (
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={camera.torchOn}
        barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39'] }}
        onBarcodeScanned={({ data }) => {
          const code = data?.trim();
          if (code) onCode(code);
        }}
      />
    );
  }
  if (!camera.permission) return null;

  const canAsk = camera.permission.canAskAgain;
  return (
    <View style={styles.notice}>
      <Text style={styles.noticeTitle}>{t('barcodeScanner.permissionTitle')}</Text>
      <Text style={styles.noticeText}>{t(canAsk ? 'barcodeScanner.permissionSubtitle' : 'barcodeScanner.permissionDeniedSubtitle')}</Text>
      <Pressable style={styles.noticeButton} onPress={() => void (canAsk ? camera.requestPermission() : Linking.openSettings())}>
        <Text style={styles.noticeButtonText}>{t(canAsk ? 'barcodeScanner.grantAccess' : 'barcodeScanner.openSettings')}</Text>
      </Pressable>
    </View>
  );
}

export function CameraButton({ icon, label, active, onPress }: { icon: AppIconName; label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!active }} style={styles.button} onPress={onPress}>
      <AppIcon name={icon} size={20} color={active ? '#ffd60a' : '#ffffff'} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  notice: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 32 },
  noticeTitle: { color: '#ffffff', fontSize: 17, fontWeight: '600', textAlign: 'center' },
  noticeText: { color: 'rgba(255,255,255,0.75)', fontSize: 14, lineHeight: 20, textAlign: 'center' },
  noticeButton: { marginTop: 8, paddingHorizontal: 20, borderRadius: 22, backgroundColor: '#ffffff' },
  noticeButtonText: { color: '#071D43', fontSize: 14, fontWeight: '600' },
  button: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.45)' },
});
