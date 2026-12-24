import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppIcon } from '@/components/app-icon';
import { Pressable } from '@/components/pressable-scale';
import { useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';

/** Sticky bottom bar from the marketplace booking flow: context on the left, the one main action on the right. */
export function ActionFooter({ children, label, onPress }: { children?: React.ReactNode; label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <View style={[styles.bar, { backgroundColor: theme.background, borderTopColor: theme.separator }]}>
      <View style={styles.context}>{children}</View>
      <Pressable accessibilityLabel={label} onPress={onPress} style={[styles.button, { backgroundColor: theme.text }]}>
        <Text style={[styles.label, { color: theme.background }]}>{label}</Text>
        <AppIcon name="arrowForward" size={17} color={theme.background} />
      </Pressable>
    </View>
  );
}

/** Small outlined pill button. `selected` fills it, for on/off actions. */
export function PillButton({
  label,
  icon,
  onPress,
  disabled,
  selected,
  accessibilityLabel,
}: {
  label: string;
  icon?: React.ComponentProps<typeof AppIcon>['name'];
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      hitSlop={6}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled, selected }}
      onPress={onPress}
      style={[
        styles.pill,
        { borderColor: selected ? theme.blueTint : theme.border, backgroundColor: selected ? theme.blueTint : theme.background },
      ]}>
      {icon ? <AppIcon name={icon} size={16} color={theme.text} /> : null}
      <Text style={[styles.pillLabel, { color: theme.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: Design.screenPadding,
    paddingTop: 12,
    paddingBottom: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  context: { flex: 1, alignItems: 'flex-start' },
  button: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 24,
    borderRadius: Design.pillRadius,
  },
  label: { fontSize: 16, fontWeight: '600' },
  pill: {
    height: 36,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 15,
    borderWidth: 1,
    borderRadius: Design.pillRadius,
  },
  pillLabel: { fontSize: 14, fontWeight: '600' },
});
