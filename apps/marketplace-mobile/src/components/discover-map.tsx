import React from 'react';

import type { MarketplaceCategoryRow, SearchItem } from '@/src/api/types';
import { MapPlaceholder } from '@/src/components/map-placeholder';

export type DiscoverMapProps = {
  items: SearchItem[];
  categories: MarketplaceCategoryRow[];
  selectedCategoryIds: string[];
  selectedSlug: string | null;
  onSelect: (slug: string | null) => void;
};

/** Web (and any platform without the native map module) keeps the list usable. */
export function DiscoverMap({ items, categories, selectedCategoryIds, selectedSlug, onSelect }: DiscoverMapProps) {
  return (
    <MapPlaceholder
      items={items}
      categories={categories}
      selectedCategoryIds={selectedCategoryIds}
      reason="web"
      selectedSlug={selectedSlug}
      onSelect={onSelect}
    />
  );
}
