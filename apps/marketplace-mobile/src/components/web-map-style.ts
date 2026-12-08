import { mapboxToken } from '@/src/config';
import {
  MARKETPLACE_MAP_STYLE,
  marketplaceMapLayerOverride,
} from '../../../../apps/marketplace-web/src/components/marketplace/salon-map-markers';

export { MARKETPLACE_MAP_STYLE };

type StyleDocument = {
  layers?: Array<{ id: string; type?: string; layout?: Record<string, unknown>; paint?: Record<string, unknown> }>;
};

let patched: Promise<string> | null = null;

/** Light v11 with the same layer overrides the website applies after the style loads. */
export function marketplaceMapStyle(): Promise<string> {
  if (!mapboxToken) return Promise.resolve(MARKETPLACE_MAP_STYLE);
  if (!patched) {
    patched = fetch(`https://api.mapbox.com/styles/v1/mapbox/light-v11?access_token=${mapboxToken}`)
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json() as Promise<StyleDocument>;
      })
      .then((style) => {
        for (const layer of style.layers ?? []) {
          const override = marketplaceMapLayerOverride(layer);
          if (override?.kind === 'hide') {
            layer.layout = { ...layer.layout, visibility: 'none' };
          }
          if (override?.kind === 'fill') {
            layer.paint = { ...layer.paint, 'fill-color': override.color };
          }
        }
        return JSON.stringify(style);
      })
      .catch(() => MARKETPLACE_MAP_STYLE);
  }
  return patched;
}
