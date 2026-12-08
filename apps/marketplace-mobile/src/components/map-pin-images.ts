import type { ImageSourcePropType } from 'react-native';

import { CATEGORY_ICON_ZOOM } from '../../../../apps/marketplace-web/src/components/marketplace/salon-map-markers';

/** Bitmaps are 3× the website marker (114px pin, 72px dot). */
const PIN_SCALE = 3;

function pin(image: ImageSourcePropType) {
  return { image, scale: PIN_SCALE };
}

export const mapPinImages = {
  herenkapper: pin(require('../../assets/map-pins/herenkapper.png')),
  'herenkapper-on': pin(require('../../assets/map-pins/herenkapper-on.png')),
  vrouwenkapper: pin(require('../../assets/map-pins/vrouwenkapper.png')),
  'vrouwenkapper-on': pin(require('../../assets/map-pins/vrouwenkapper-on.png')),
  'haar-en-styling': pin(require('../../assets/map-pins/haar-en-styling.png')),
  'haar-en-styling-on': pin(require('../../assets/map-pins/haar-en-styling-on.png')),
  keratine: pin(require('../../assets/map-pins/keratine.png')),
  'keratine-on': pin(require('../../assets/map-pins/keratine-on.png')),
  'wenkbrauwen-en-wimpers': pin(require('../../assets/map-pins/wenkbrauwen-en-wimpers.png')),
  'wenkbrauwen-en-wimpers-on': pin(require('../../assets/map-pins/wenkbrauwen-en-wimpers-on.png')),
  massagesalon: pin(require('../../assets/map-pins/massagesalon.png')),
  'massagesalon-on': pin(require('../../assets/map-pins/massagesalon-on.png')),
  ontharing: pin(require('../../assets/map-pins/ontharing.png')),
  'ontharing-on': pin(require('../../assets/map-pins/ontharing-on.png')),
  nagels: pin(require('../../assets/map-pins/nagels.png')),
  'nagels-on': pin(require('../../assets/map-pins/nagels-on.png')),
  gezichtsbehandeling: pin(require('../../assets/map-pins/gezichtsbehandeling.png')),
  'gezichtsbehandeling-on': pin(require('../../assets/map-pins/gezichtsbehandeling-on.png')),
  'make-up': pin(require('../../assets/map-pins/make-up.png')),
  'make-up-on': pin(require('../../assets/map-pins/make-up-on.png')),
  'tatoeages-en-piercings': pin(require('../../assets/map-pins/tatoeages-en-piercings.png')),
  'tatoeages-en-piercings-on': pin(require('../../assets/map-pins/tatoeages-en-piercings-on.png')),
  salon: pin(require('../../assets/map-pins/salon.png')),
  'salon-on': pin(require('../../assets/map-pins/salon-on.png')),
  all: pin(require('../../assets/map-pins/all.png')),
  'all-on': pin(require('../../assets/map-pins/all-on.png')),
  dot: pin(require('../../assets/map-pins/dot.png')),
  'dot-on': pin(require('../../assets/map-pins/dot-on.png')),
};

// Mapbox only accepts zoom as the input of a top-level step or interpolate.
export const mapPinIconImage = [
  'step',
  ['zoom'],
  ['case', ['==', ['get', 'selected'], 1], 'dot-on', 'dot'],
  CATEGORY_ICON_ZOOM,
  ['case', ['==', ['get', 'selected'], 1], ['concat', ['get', 'icon'], '-on'], ['get', 'icon']],
] as const;

export const mapPinIconSizeStyle = [
  'step',
  ['zoom'],
  ['case', ['==', ['get', 'selected'], 1], 1.3, 1],
  CATEGORY_ICON_ZOOM,
  ['case', ['==', ['get', 'selected'], 1], 1.08, 1],
] as const;

const STACK_LIFT = 42;
const MAX_STACK = 8;
const SELECTED_PIN_SCALE = 1.08;

/** icon-offset is multiplied by icon-size, so the stored lift is 42pt / scale. */
function stackOffsets(scale: number) {
  const expression: unknown[] = ['match', ['get', 'stack']];
  for (let stack = 0; stack <= MAX_STACK; stack += 1) {
    expression.push(stack, ['literal', [0, (-STACK_LIFT * stack) / scale]]);
  }
  expression.push(['literal', [0, (-STACK_LIFT * MAX_STACK) / scale]]);
  return expression;
}

/**
 * icon-translate only accepts zoom, so a per-salon stack has to live on
 * icon-offset. Values are literals because this property cannot build an array
 * from a feature value.
 */
export const mapPinIconOffset = [
  'step',
  ['zoom'],
  ['literal', [0, 0]],
  CATEGORY_ICON_ZOOM,
  ['case', ['==', ['get', 'selected'], 1], stackOffsets(SELECTED_PIN_SCALE), stackOffsets(1)],
];
