import Mapbox from '@rnmapbox/maps';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { MarketplaceCategoryRow, SearchItem } from '@/src/api/types';
import { MapPlaceholder } from '@/src/components/map-placeholder';
import {
  mapPinIconImage,
  mapPinIconOffset,
  mapPinIconSizeStyle,
  mapPinImages,
} from '@/src/components/map-pin-images';
import { salonPinIcon } from '@/src/components/salon-pin';
import { mapboxToken } from '@/src/config';
import { bboxCenter } from '@/src/lib/geo';
import { marketplaceMapStyle } from '@/src/components/web-map-style';
import { useDiscovery } from '@/src/store/discovery';

const MAP_SEARCH_DEBOUNCE_MS = 750;

if (mapboxToken) {
  void Mapbox.setAccessToken(mapboxToken);
}

export function DiscoverMap({
  items,
  categories,
  selectedCategoryIds,
  selectedSlug,
  onSelect,
}: {
  items: SearchItem[];
  categories: MarketplaceCategoryRow[];
  selectedCategoryIds: string[];
  selectedSlug: string | null;
  onSelect: (slug: string | null) => void;
}) {
  const center = useDiscovery((state) => state.center);
  const searchWithinBounds = useDiscovery((state) => state.searchWithinBounds);
  const ignoreCenter = useRef<{ lat: number; lng: number } | null>(null);
  const cameraRef = useRef<React.ComponentRef<typeof Mapbox.Camera>>(null);
  const moved = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ignoreMapPress = useRef(false);
  const [styleJSON, setStyleJSON] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void marketplaceMapStyle().then((style) => {
      if (alive) setStyleJSON(style);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    // A pan stores the map center for the 100 km search. Don't pull the camera back to it.
    const ignored = ignoreCenter.current;
    if (ignored && ignored.lat === center.lat && ignored.lng === center.lng) {
      ignoreCenter.current = null;
      return;
    }
    ignoreCenter.current = null;
    cameraRef.current?.setCamera({
      centerCoordinate: [center.lng, center.lat],
      zoomLevel: 12,
      animationDuration: 400,
    });
  }, [center.lat, center.lng]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    if (selectedSlug && !items.some((item) => item.slug === selectedSlug)) {
      onSelect(null);
    }
  }, [items, onSelect, selectedSlug]);

  const markers = useMemo(() => {
    const occupied = new Map<string, number>();
    return items.map((item) => {
      const key = `${item.lng.toFixed(4)},${item.lat.toFixed(4)}`;
      const stack = occupied.get(key) ?? 0;
      occupied.set(key, stack + 1);
      return {
        item,
        stack,
        icon: salonPinIcon(item.categoryIds, categories, selectedCategoryIds[0] ?? null),
      };
    });
  }, [categories, items, selectedCategoryIds]);

  if (!mapboxToken) {
    return (
      <MapPlaceholder
        items={items}
        categories={categories}
        selectedCategoryIds={selectedCategoryIds}
        reason="token"
        selectedSlug={selectedSlug}
        onSelect={onSelect}
      />
    );
  }

  if (!styleJSON) return <View style={StyleSheet.absoluteFill} />;

  return (
    <Mapbox.MapView
      style={StyleSheet.absoluteFill}
      styleURL={styleJSON}
      rotateEnabled={false}
      pitchEnabled={false}
      logoEnabled
      attributionEnabled
      scaleBarEnabled={false}
      onPress={() => {
        if (ignoreMapPress.current) {
          ignoreMapPress.current = false;
          return;
        }
        onSelect(null);
      }}
      onCameraChanged={(state) => {
        if (state.gestures.isGestureActive) {
          moved.current = true;
          if (timer.current) clearTimeout(timer.current);
        }
      }}
      onMapIdle={(state) => {
        if (!moved.current) return;
        moved.current = false;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          const { ne, sw } = state.properties.bounds;
          const visible = {
            minLng: sw[0],
            minLat: sw[1],
            maxLng: ne[0],
            maxLat: ne[1],
          };
          ignoreCenter.current = bboxCenter(visible);
          searchWithinBounds(visible);
        }, MAP_SEARCH_DEBOUNCE_MS);
      }}>
      <Mapbox.Camera
        ref={cameraRef}
        defaultSettings={{ centerCoordinate: [center.lng, center.lat], zoomLevel: 12 }}
      />
      <Mapbox.Images images={mapPinImages} />
      <Mapbox.ShapeSource
        id="marketplace-salons"
        shape={{
          type: 'FeatureCollection',
          features: markers.map(({ item, stack, icon }) => ({
            type: 'Feature',
            properties: {
              slug: item.slug,
              name: item.name,
              icon,
              stack,
              selected: item.slug === selectedSlug ? 1 : 0,
            },
            geometry: { type: 'Point', coordinates: [item.lng, item.lat] },
          })),
        }}
        onPress={(event) => {
          const slug = event.features[0]?.properties?.slug;
          if (typeof slug !== 'string') return;
          ignoreMapPress.current = true;
          setTimeout(() => {
            ignoreMapPress.current = false;
          }, 0);
          onSelect(slug);
        }}>
        <Mapbox.SymbolLayer
          id="salon-pins"
          style={{
            iconImage: mapPinIconImage as unknown as string,
            iconSize: mapPinIconSizeStyle as unknown as number,
            iconOffset: mapPinIconOffset as unknown as number[],
            iconAnchor: 'center',
            iconAllowOverlap: true,
            iconIgnorePlacement: true,
          }}
        />
      </Mapbox.ShapeSource>
    </Mapbox.MapView>
  );
}
