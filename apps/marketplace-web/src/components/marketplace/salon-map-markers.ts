export const MARKETPLACE_MAP_STYLE = "mapbox://styles/mapbox/light-v11";
export const MARKETPLACE_WATER = "#dce6f4";
export const MARKETPLACE_LANDUSE = "#e6eddf";

export const CATEGORY_ICON_ZOOM = 8.5;

type MapLayer = { id: string; type?: string };

/** Shared with the mobile map: hide place icons, pale water, pale parks. */
export function marketplaceMapLayerOverride(layer: MapLayer):
  | { kind: "hide" }
  | { kind: "fill"; color: string }
  | null {
  if (/poi-label|transit-label/.test(layer.id)) return { kind: "hide" };
  if (layer.id === "water" && layer.type === "fill") return { kind: "fill", color: MARKETPLACE_WATER };
  if (/landuse/.test(layer.id) && layer.type === "fill") return { kind: "fill", color: MARKETPLACE_LANDUSE };
  return null;
}

export function markerPresentation(zoom: number, stack: number) {
  const compact = zoom < CATEGORY_ICON_ZOOM;
  return {
    compact,
    // Zoomed-out dots stay on each salon's real coordinate.
    offset: [0, compact ? 0 : -stack * 42] as [number, number],
  };
}
