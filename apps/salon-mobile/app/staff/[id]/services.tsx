import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { RowListSkeleton } from '@/components/content-skeletons';
import { EmptyState } from '@/components/empty-state';
import { HeaderButton } from '@/components/header-button';
import { Button, ErrorBanner, FormScreen, ListGroup, ListRow, useTheme } from '@/components/ui';
import { useAuth } from '@/contexts/auth-context';
import { useLocation } from '@/contexts/location-context';
import { fetchServices, type ServiceWithVariants } from '@/lib/api/services';
import { fetchStaffServiceIds, updateStaffServices } from '@/lib/api/staff';
import { COLOR_MAP, mapTreatmentColorToEventColor } from '@/lib/treatment-colors';

/** Which services this person can be booked for at the current location. */
export default function StaffServicesScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { companyId } = useAuth();
  const { locationId } = useLocation();

  const [services, setServices] = React.useState<ServiceWithVariants[] | null>(null);
  const [saved, setSaved] = React.useState<Set<string>>(new Set());
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!id || !companyId || !locationId) return;
    let open = true;
    Promise.all([fetchServices(companyId, locationId), fetchStaffServiceIds(id, locationId)])
      .then(([all, ids]) => {
        if (!open) return;
        setServices(all);
        setSaved(new Set(ids));
        setSelected(new Set(ids));
      })
      .catch(() => {
        if (open) setError(t('staff.failedToLoad'));
      });
    return () => {
      open = false;
    };
  }, [companyId, id, locationId, t]);

  const all = services ?? [];
  const allSelected = all.length > 0 && all.every((service) => selected.has(service.id));
  const added = all.filter((service) => selected.has(service.id) && !saved.has(service.id)).map((service) => service.id);
  const removed = all.filter((service) => !selected.has(service.id) && saved.has(service.id)).map((service) => service.id);

  const toggle = (serviceId: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(serviceId)) next.add(serviceId);
      return next;
    });

  const save = async () => {
    if (!id || !companyId || !locationId) return;
    setSaving(true);
    setError(null);
    try {
      await updateStaffServices({ staffId: id, companyId, locationId, added, removed });
      router.back();
    } catch {
      setError(t('staff.failedToSave'));
      setSaving(false);
    }
  };

  const header = (
    <Stack.Screen
      options={{
        headerShown: true,
        title: t('service.title'),
        headerRight: all.length > 0
          ? () => (
              <HeaderButton
                style={styles.headerButton}
                hitSlop={8}
                disabled={saving}
                onPress={() => setSelected(allSelected ? new Set() : new Set(all.map((service) => service.id)))}>
                <Text style={[styles.headerText, { color: theme.tint }]}>{t(allSelected ? 'staff.selectNone' : 'staff.selectAll')}</Text>
              </HeaderButton>
            )
          : undefined,
      }}
    />
  );

  if (all.length === 0) {
    return (
      <SafeAreaView style={[styles.page, { backgroundColor: theme.background }]} edges={['left', 'right', 'bottom']}>
        {header}
        {error ? (
          <EmptyState icon="cut" title={error} />
        ) : services ? (
          <EmptyState icon="cut" title={t('service.noServices')} />
        ) : (
          <RowListSkeleton count={8} avatar={false} />
        )}
      </SafeAreaView>
    );
  }

  return (
    <>
      {header}
      <FormScreen
        footer={
          <>
            <ErrorBanner message={error} />
            <Button label={t('client.save')} onPress={() => void save()} loading={saving} disabled={added.length + removed.length === 0} />
          </>
        }>
        <ListGroup inset={40}>
          {all.map((service) => (
            <ListRow
              key={service.id}
              title={service.name}
              leading={
                <View style={[styles.swatch, { backgroundColor: COLOR_MAP[mapTreatmentColorToEventColor(service.color, service.name)] }]} />
              }
              chevron={false}
              selected={selected.has(service.id)}
              disabled={saving}
              onPress={() => toggle(service.id)}
            />
          ))}
        </ListGroup>
      </FormScreen>
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  headerButton: { width: 'auto', minWidth: 0, paddingHorizontal: 4 },
  headerText: { fontSize: 15, fontWeight: '700' },
  swatch: { width: 12, height: 12, borderRadius: 6 },
});
