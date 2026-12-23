import React from 'react';
import { ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { Pressable } from '@/components/pressable-scale';
import { useTheme } from '@/components/ui';
import { Design } from '@/constants/theme';

const TIMING = { duration: 260, easing: Easing.bezier(0.25, 1, 0.5, 1) };

type Item<Key extends string> = { key: Key; label: string; badge?: React.ReactNode };
type Props<Key extends string> = { items: Item<Key>[]; selected: Key; onSelect: (key: Key) => void };

/** Same motion as marketplace-mobile: one marker slides and resizes to the selected item, which scrolls to the middle. */
function useSlidingMarker(selected: string) {
  const listRef = React.useRef<ScrollView>(null);
  const viewport = React.useRef(0);
  const placed = React.useRef(false);
  const [frames, setFrames] = React.useState<Record<string, { x: number; width: number }>>({});
  const x = useSharedValue(0);
  const width = useSharedValue(0);
  const frame = frames[selected];

  React.useEffect(() => {
    if (!frame) return;
    x.set(placed.current ? withTiming(frame.x, TIMING) : frame.x);
    width.set(placed.current ? withTiming(frame.width, TIMING) : frame.width);
    if (placed.current) {
      listRef.current?.scrollTo({ x: Math.max(0, frame.x - (viewport.current - frame.width) / 2), animated: true });
    }
    placed.current = true;
  }, [frame, width, x]);

  const markerStyle = useAnimatedStyle(() => ({ width: width.get(), transform: [{ translateX: x.get() }] }));
  return {
    listRef,
    markerStyle: [{ opacity: frame ? 1 : 0 }, markerStyle],
    onListLayout: (event: LayoutChangeEvent) => {
      viewport.current = event.nativeEvent.layout.width;
    },
    onItemLayout: (key: string) => (event: LayoutChangeEvent) => {
      const { x: left, width: itemWidth } = event.nativeEvent.layout;
      setFrames((current) =>
        current[key]?.x === left && current[key]?.width === itemWidth
          ? current
          : { ...current, [key]: { x: left, width: itemWidth } },
      );
    },
  };
}

/** Section tabs with a sliding underline. */
export function SectionTabs<Key extends string>({ items, selected, onSelect }: Props<Key>) {
  const theme = useTheme();
  const { listRef, markerStyle, onListLayout, onItemLayout } = useSlidingMarker(selected);
  return (
    <View style={[styles.tabBar, { borderBottomColor: theme.border }]}>
      <ScrollView
        ref={listRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        onLayout={onListLayout}
        contentContainerStyle={styles.tabs}>
        {items.map((item) => (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: item.key === selected }}
            onPress={() => onSelect(item.key)}
            onLayout={onItemLayout(item.key)}
            style={styles.tab}>
            <Text style={[styles.tabLabel, { color: item.key === selected ? theme.text : theme.muted }]}>{item.label}</Text>
            {item.badge}
          </Pressable>
        ))}
        <Animated.View pointerEvents="none" style={[styles.underline, { backgroundColor: theme.text }, markerStyle]} />
      </ScrollView>
    </View>
  );
}

/** Filter chips with a pill that slides to the selected chip. */
export function ChipTabs<Key extends string>({ items, selected, onSelect }: Props<Key>) {
  const theme = useTheme();
  const { listRef, markerStyle, onListLayout, onItemLayout } = useSlidingMarker(selected);
  return (
    <ScrollView
      ref={listRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      onLayout={onListLayout}
      style={styles.chipList}
      contentContainerStyle={styles.chips}>
      <Animated.View pointerEvents="none" style={[styles.pill, { backgroundColor: theme.text }, markerStyle]} />
      {items.map((item) => {
        const active = item.key === selected;
        return (
          <Pressable
            key={item.key}
            hitSlop={2}
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(item.key)}
            onLayout={onItemLayout(item.key)}
            style={[styles.chip, { borderColor: active ? 'transparent' : theme.border }]}>
            <Text style={[styles.chipLabel, { color: active ? theme.background : theme.text }]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  tabBar: { borderBottomWidth: StyleSheet.hairlineWidth },
  tabs: { paddingHorizontal: Design.screenPadding, gap: 24 },
  tab: { height: 46, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  tabLabel: { fontSize: 15, fontWeight: '600' },
  underline: { position: 'absolute', left: 0, bottom: 0, height: 3, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  chipList: { flexGrow: 0 },
  chips: { paddingHorizontal: Design.screenPadding, gap: 8 },
  chip: { height: 40, minHeight: 40, paddingHorizontal: 16, borderWidth: 1, borderRadius: Design.pillRadius },
  chipLabel: { fontSize: 14, fontWeight: '600' },
  pill: { position: 'absolute', left: 0, top: 0, height: 40, borderRadius: Design.pillRadius },
});
