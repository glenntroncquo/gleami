import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { categoryIconPaths, type CategoryIconKey } from '../../../../apps/marketplace-web/src/components/marketplace/category-icons';

const INK = '#0b1c3f';
const ACTIVE_DOT = '#5b7cf0';

/**
 * Website `.mapMarker`: 38px hit target, 36px white circle, 20px stroke icon.
 * Zoomed out, a 10px dot inside a 24px target. `lift` shifts co-located pins up
 * while the view stays centered on the coordinate.
 */
export function SalonMapMarker({
  icon,
  active,
  compact,
  lift,
}: {
  icon: CategoryIconKey;
  active: boolean;
  compact: boolean;
  lift: number;
}) {
  const box = compact ? 24 : 38;
  return (
    <View
      collapsable={false}
      style={{ width: box, height: box + lift * 2, alignItems: 'center' }}>
      {compact ? (
        <View style={[styles.dotWrap, active && styles.dotWrapActive]}>
          <View style={[styles.dot, active && styles.dotActive]} />
        </View>
      ) : (
        <View style={[styles.hit, active && styles.hitActive]}>
          <View style={[styles.pin, active && styles.pinActive]}>
            <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
              {categoryIconPaths[icon].map((d, index) => (
                <Path
                  key={`${icon}-${index}`}
                  d={d}
                  fill="none"
                  stroke={active ? '#ffffff' : INK}
                  strokeWidth={1.65}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
            </Svg>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hit: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hitActive: { transform: [{ scale: 1.08 }] },
  pin: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#d3d8e6',
    backgroundColor: '#ffffff',
    shadowColor: INK,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.09,
    shadowRadius: 8,
    elevation: 3,
  },
  pinActive: {
    borderColor: INK,
    backgroundColor: INK,
    shadowOpacity: 0.19,
    shadowRadius: 14,
  },
  dotWrap: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotWrapActive: { transform: [{ scale: 1.3 }] },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: '#ffffff',
    backgroundColor: INK,
    shadowColor: INK,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.15,
    shadowRadius: 2,
  },
  dotActive: {
    backgroundColor: ACTIVE_DOT,
    borderColor: '#ffffff',
  },
});
