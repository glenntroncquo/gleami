import {
  categoryIconKey,
  primarySalonCategory,
  type IconCategory,
} from '../../../../apps/marketplace-web/src/components/marketplace/category-icons';
import { markerPresentation } from '../../../../apps/marketplace-web/src/components/marketplace/salon-map-markers';

export { markerPresentation };
export type { CategoryIconKey } from '../../../../apps/marketplace-web/src/components/marketplace/category-icons';

/**
 * Website pin rule: the selected category when this salon offers it, otherwise
 * the first category that has its own icon. Search rows only carry category
 * ids, so those are resolved in the salon's order before that call.
 */
export function salonPinIcon(
  categoryIds: readonly string[],
  catalog: readonly IconCategory[],
  selectedId: string | null,
) {
  const offered = categoryIds.flatMap((id) => {
    const category = catalog.find((item) => item.id === id);
    return category ? [category] : [];
  });
  return categoryIconKey(primarySalonCategory(offered, selectedId)?.slug);
}
