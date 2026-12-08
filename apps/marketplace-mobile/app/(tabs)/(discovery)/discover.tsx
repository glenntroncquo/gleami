import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SearchBar } from '@/src/components/expandable-search';
import { DiscoverMap } from '@/src/components/discover-map';
import { DiscoverSheet, discoverSheetCollapsedHeight } from '@/src/components/discover-sheet';
import { MapSalonCard } from '@/src/components/map-salon-card';
import { useCategories, useSearchResults } from '@/src/hooks/use-marketplace';
import { useDiscovery } from '@/src/store/discovery';

/** Matches the results search pill in expandable-search. */
const TOP_CONTROL_HEIGHT = 40;

export default function DiscoverScreen() {
  const { expandSearch } = useLocalSearchParams<{ expandSearch?: string }>();
  const openSheet = useLocalSearchParams<{ openSheet?: string }>().openSheet === '1';
  const insets = useSafeAreaInsets();
  const [searchBarHeight, setSearchBarHeight] = useState(TOP_CONTROL_HEIGHT);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [sheetCollapsed, setSheetCollapsed] = useState(true);
  const sheetTopInset = insets.top + 8 + searchBarHeight + 20;
  const q = useDiscovery((state) => state.q);
  const categoryIds = useDiscovery((state) => state.categoryIds);
  const categoryId = categoryIds[0] ?? null;
  const categoryCount = categoryIds.length;
  const locationLabel = useDiscovery((state) => state.locationLabel);
  const initializeDeviceLocation = useDiscovery((state) => state.initializeDeviceLocation);
  const focusResults = useDiscovery((state) => state.focusResults);
  const focusedQuery = useRef('');
  const categories = useCategories();
  const search = useSearchResults();
  const items = useMemo(
    () => search.data?.pages.flatMap((page) => page.items) ?? [],
    [search.data],
  );
  const selected = items.find((item) => item.slug === selectedSlug) ?? null;
  const categoryName = categories.data?.find((category) => category.id === categoryId)?.name;
  const summary = q || (categoryCount > 1 ? `${categoryCount} behandelingen` : categoryName) || 'Alle behandelingen';

  useEffect(() => {
    const trimmed = q.trim();
    if (!trimmed) {
      focusedQuery.current = '';
      return;
    }
    const top = items[0];
    if (!top || focusedQuery.current === trimmed) return;
    focusedQuery.current = trimmed;
    focusResults({ lat: top.lat, lng: top.lng });
  }, [q, items, focusResults]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (cancelled) return;
        await initializeDeviceLocation();
      } catch { /* Keep the Ghent fallback. */ }
    })();
    return () => {
      cancelled = true;
    };
  }, [initializeDeviceLocation]);

  return (
    <View className="flex-1 bg-canvas">
      <DiscoverMap
        items={items}
        categories={categories.data ?? []}
        selectedCategoryIds={categoryIds}
        selectedSlug={selectedSlug}
        onSelect={setSelectedSlug}
      />
      <View pointerEvents="box-none" className="absolute inset-0">
        <View pointerEvents="box-none" style={{ paddingTop: insets.top + 8 }}>
          <View
            pointerEvents="box-none"
            onLayout={(event) => setSearchBarHeight(event.nativeEvent.layout.height)}
            style={{ paddingHorizontal: 20 }}
            className="flex-row items-center gap-2">
            <Pressable accessibilityRole="button" accessibilityLabel="Locatie wijzigen" onPress={() => router.push('/location')} style={{ height: TOP_CONTROL_HEIGHT }} className="max-w-[46%] shrink flex-row items-center gap-1.5 rounded-full bg-white/95 px-3.5 shadow-sm">
              <Ionicons name="location" size={15} color="#6488E8" /><Text numberOfLines={1} className="shrink text-xs font-semibold text-ink">{locationLabel}</Text><Ionicons name="chevron-down" size={12} color="#071D43" />
            </Pressable>
            <View className="min-w-0 flex-1">
              <SearchBar variant="results" summary={summary} autoExpand={expandSearch === '1'} />
            </View>
          </View>
        </View>
      </View>
      <DiscoverSheet topInset={sheetTopInset} openInitially={openSheet} onCollapsedChange={setSheetCollapsed} />
      {selected && sheetCollapsed ? (
        <View pointerEvents="box-none" className="absolute inset-x-0 px-4" style={{ bottom: discoverSheetCollapsedHeight(insets.bottom) + 12, zIndex: 20 }}>
          <MapSalonCard item={selected} onClose={() => setSelectedSlug(null)} />
        </View>
      ) : null}
    </View>
  );
}
