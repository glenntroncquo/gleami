import * as Haptics from 'expo-haptics';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { PillButton } from '@/components/action-footer';
import { AppIcon } from '@/components/app-icon';
import { Pressable } from '@/components/pressable-scale';
import { ListGroup, ListRow, useTheme } from '@/components/ui';
import {
  fetchDefaultVariant,
  fetchLocationStock,
  fetchOpenedBottle,
  recordBottleOpened,
  undoBottleOpened,
} from '@/lib/api/products';

type Bottle = {
  variantId: string;
  /** Null when this product's stock is not tracked. */
  onHand: number | null;
  /** The recorded bottle, while it can still be undone here. */
  usageId: string | null;
};

type Props = {
  productId: string;
  locationId: string;
  /** Links the bottle to a visit and its stylist. */
  appointmentId?: string;
  onChange?: () => void;
};

/** One tap takes a bottle out of stock when it is opened. Nothing else on the fiche touches stock. */
export function BottleOpened(props: Props) {
  // A different product or visit starts over instead of briefly showing the previous one.
  return <BottleOpenedRow key={`${props.productId}:${props.locationId}:${props.appointmentId ?? ''}`} {...props} />;
}

/** The same action as a small on/off pill, for on the fiche. */
export function BottlePill(props: Props) {
  return <BottlePillButton key={`${props.productId}:${props.locationId}:${props.appointmentId ?? ''}`} {...props} />;
}

function BottlePillButton(props: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const { bottle, status, load, toggle } = useOpenedBottle(props);
  if (status === 'loadFailed') {
    return <PillButton icon="refresh" label={t('fiche.bottle.opened')} onPress={() => void load()} />;
  }
  if (!bottle) return null;
  const opened = bottle.usageId !== null;
  return (
    <View style={styles.wrap}>
      <PillButton
        icon={opened ? 'check' : undefined}
        label={t('fiche.bottle.opened')}
        accessibilityLabel={opened ? `${t('fiche.bottle.opened')}. ${t('fiche.bottle.undo')}` : t('fiche.bottle.open')}
        selected={opened}
        disabled={status === 'saving'}
        onPress={() => void toggle()}
      />
      {status === 'saveFailed' ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: theme.error }]}>
          {t('fiche.bottle.failed')}
        </Text>
      ) : null}
    </View>
  );
}

function useOpenedBottle({ productId, locationId, appointmentId, onChange }: Props) {
  const [bottle, setBottle] = React.useState<Bottle | null>(null);
  const [status, setStatus] = React.useState<'loading' | 'ready' | 'loadFailed' | 'saving' | 'saveFailed'>('loading');
  const busy = React.useRef(false);

  const load = React.useCallback(async () => {
    try {
      const variant = await fetchDefaultVariant(productId);
      if (!variant) return;
      const [stock, usageId] = await Promise.all([
        variant.track_inventory ? fetchLocationStock(variant.id, locationId) : null,
        appointmentId ? fetchOpenedBottle(appointmentId, variant.id) : null,
      ]);
      setBottle({ variantId: variant.id, onHand: stock?.on_hand ?? null, usageId });
      setStatus('ready');
    } catch {
      setStatus('loadFailed');
    }
  }, [productId, locationId, appointmentId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const toggle = async () => {
    if (!bottle || busy.current) return;
    busy.current = true;
    Haptics.selectionAsync();
    setStatus('saving');
    try {
      const { variantId, onHand, usageId } = bottle;
      let opened: string | null = null;
      if (usageId) await undoBottleOpened(usageId);
      else opened = await recordBottleOpened({ variantId, locationId, appointmentId });
      setBottle({ variantId, onHand: onHand === null ? null : onHand + (usageId ? 1 : -1), usageId: opened });
      setStatus('ready');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onChange?.();
    } catch {
      setStatus('saveFailed');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      busy.current = false;
    }
  };

  return { bottle, status, load, toggle };
}

function BottleOpenedRow(props: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const { bottle, status, load, toggle } = useOpenedBottle(props);

  if (status === 'loadFailed') {
    return (
      <ListGroup>
        <ListRow
          icon="inventory"
          title={t('fiche.bottle.loadFailed')}
          chevron={false}
          onPress={() => void load()}
          trailing={<Text style={[styles.action, { color: theme.brandBlue }]}>{t('fiche.retry')}</Text>}
        />
      </ListGroup>
    );
  }
  if (!bottle) return null;

  const opened = bottle.usageId !== null;
  return (
    <View style={styles.wrap}>
      <ListGroup>
        <ListRow
          leading={
            <AppIcon
              name={opened ? 'check' : 'inventory'}
              size={20}
              color={opened ? theme.success : theme.text}
            />
          }
          title={t(opened ? 'fiche.bottle.opened' : 'fiche.bottle.open')}
          subtitle={bottle.onHand === null ? null : t('fiche.bottle.left', { count: bottle.onHand })}
          chevron={false}
          disabled={status === 'saving'}
          // Only the undo label undoes, so an extra tap on the row cannot put the bottle back.
          onPress={opened ? undefined : () => void toggle()}
          trailing={
            status === 'saving' ? (
              <ActivityIndicator size="small" color={theme.muted} />
            ) : opened ? (
              <Pressable onPress={() => void toggle()} style={styles.undo}>
                <Text style={[styles.action, { color: theme.brandBlue }]}>{t('fiche.bottle.undo')}</Text>
              </Pressable>
            ) : (
              <AppIcon name="add" size={18} color={theme.muted} />
            )
          }
        />
      </ListGroup>
      {status === 'saveFailed' ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: theme.error }]}>
          {t('fiche.bottle.failed')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  action: { fontSize: 14, fontWeight: '600' },
  undo: { paddingLeft: 12 },
  error: { fontSize: 13, paddingHorizontal: 4 },
});
