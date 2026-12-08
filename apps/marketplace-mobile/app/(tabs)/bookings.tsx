import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, SectionList, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { MyAppointment } from '@/src/api/appointments';
import { useAuth } from '@/src/auth/auth-context';
import { openBooking } from '@/src/booking/navigation';
import { ErrorState, OfflineState, ScreenState } from '@/src/components/screen-state';
import { SkeletonBlock } from '@/src/components/skeleton';
import { useMyAppointments } from '@/src/hooks/use-appointments';
import { usePullRefresh } from '@/src/hooks/use-pull-refresh';
import { t } from '@/src/i18n';
import { appointmentWhen, isUpcoming, itemCountLabel } from '@/src/lib/appointment-label';
import { useOnline } from '@/src/lib/online';
import { brandColors } from '@/src/theme/colors';

type AppointmentSection = { title: string; data: MyAppointment[] };

export default function BookingsScreen() {
  const insets = useSafeAreaInsets();
  const { user, loading } = useAuth();
  const online = useOnline();
  const appointments = useMyAppointments();
  const pullRefresh = usePullRefresh(appointments.refetch);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');

  const refetch = appointments.refetch;
  const userId = user?.id;
  useFocusEffect(
    useCallback(() => {
      if (userId) void refetch();
    }, [userId, refetch]),
  );

  const sections = useMemo<AppointmentSection[]>(() => {
    const now = new Date();
    const needle = query.trim().toLowerCase();
    const rows = (appointments.data ?? []).filter((item) => {
      if (!needle) return true;
      return (
        item.locationName.toLowerCase().includes(needle) ||
        item.services.some((service) => service.toLowerCase().includes(needle))
      );
    });
    const upcoming = rows.filter((item) => isUpcoming(item, now)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    const past = rows.filter((item) => !isUpcoming(item, now)).sort((a, b) => b.startsAt.localeCompare(a.startsAt));
    return [
      { title: t('bookings.upcoming'), data: upcoming },
      { title: t('bookings.past'), data: past },
    ].filter((section) => section.data.length > 0);
  }, [appointments.data, query]);

  const count = appointments.data?.length ?? 0;

  return (
    <View className="flex-1 bg-white" style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 88 }}>
      <View className="flex-row items-center justify-end px-5">
        <Pressable
          onPress={() => setSearching((current) => !current)}
          accessibilityRole="button"
          accessibilityLabel={t('bookings.search')}
          className="h-11 w-11 items-center justify-center rounded-full border border-line">
          <Ionicons name={searching ? 'close' : 'search'} size={20} color={brandColors.navy} />
        </Pressable>
      </View>
      <Text className="px-5 pb-4 pt-2 text-[32px] font-bold tracking-tight text-ink">{t('bookings.title')}</Text>
      {searching ? (
        <View className="mx-5 mb-3 h-11 justify-center rounded-full border border-line px-4">
          <TextInput
            value={query}
            onChangeText={setQuery}
            autoFocus
            placeholder={t('bookings.search')}
            placeholderTextColor={brandColors.muted}
            accessibilityLabel={t('bookings.search')}
            className="text-base text-ink"
          />
        </View>
      ) : null}
      {loading ? (
        <AppointmentSkeletons />
      ) : !user ? (
        <View className="flex-1 justify-center">
          <ScreenState
            icon="calendar-outline"
            title={t('bookings.signInTitle')}
            body={t('bookings.signInBody')}
            actionLabel={t('bookings.signIn')}
            onAction={() => router.push('/auth')}
          />
        </View>
      ) : !online && !appointments.data ? (
        <OfflineState onRetry={() => appointments.refetch()} />
      ) : appointments.isLoading ? (
        <AppointmentSkeletons />
      ) : appointments.isError ? (
        <View className="flex-1 justify-center">
          <ErrorState onRetry={() => appointments.refetch()} />
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingBottom: 24, flexGrow: 1 }}
          refreshing={pullRefresh.refreshing}
          onRefresh={pullRefresh.onRefresh}
          stickySectionHeadersEnabled={false}
          ListHeaderComponent={
            <View className="mb-5 flex-row px-5">
              <View className="flex-row items-center rounded-full bg-ink px-4 py-2">
                <Text className="text-sm font-semibold text-white">{t('bookings.appointments')}</Text>
                <View className="ml-2 min-w-5 items-center rounded-full bg-white/20 px-1.5">
                  <Text className="text-xs font-semibold text-white">{count}</Text>
                </View>
              </View>
            </View>
          }
          ListEmptyComponent={
            <ScreenState
              icon="calendar-outline"
              title={t('bookings.emptyTitle')}
              body={query.trim() ? t('discover.emptyQueryBody') : t('bookings.emptyBody')}
              actionLabel={query.trim() ? undefined : t('bookings.discover')}
              onAction={query.trim() ? undefined : () => router.push('/(tabs)')}
            />
          }
          renderSectionHeader={({ section }) => (
            <Text className="mb-1 mt-2 px-5 text-lg font-bold text-ink">{section.title}</Text>
          )}
          renderItem={({ item }) => <AppointmentRow appointment={item} />}
        />
      )}
    </View>
  );
}

function AppointmentSkeletons() {
  return (
    <View className="gap-4 px-5 pt-2">
      <SkeletonBlock style={{ height: 72, borderRadius: 16 }} />
      <SkeletonBlock style={{ height: 72, borderRadius: 16 }} />
    </View>
  );
}

function AppointmentRow({ appointment }: { appointment: MyAppointment }) {
  const open = () => router.push({ pathname: '/appointment/[id]', params: { id: appointment.id } });
  return (
    <View className="mx-5 flex-row items-center gap-3 border-b border-line py-4">
      <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={appointment.locationName} className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70">
        {appointment.locationImageUrl ? (
          <Image source={{ uri: appointment.locationImageUrl }} style={{ width: 56, height: 56, borderRadius: 12 }} contentFit="cover" />
        ) : (
          <View className="h-14 w-14 rounded-xl bg-line" />
        )}
        <View className="min-w-0 flex-1">
          <Text className="text-base font-semibold text-ink" numberOfLines={1}>{appointment.locationName}</Text>
          <Text className="mt-0.5 text-sm text-muted" numberOfLines={1}>{appointmentWhen(appointment)}</Text>
          <Text className="mt-0.5 text-sm text-muted" style={appointment.isCanceled ? { color: '#F43F5E' } : undefined} numberOfLines={1}>
            {appointment.isCanceled ? `${t('bookings.canceled')} · ` : ''}
            {itemCountLabel(Math.max(appointment.services.length, 1))}
          </Text>
        </View>
      </Pressable>
      <Pressable
        onPress={() => openBooking(appointment.locationSlug)}
        accessibilityRole="button"
        accessibilityLabel={t('bookings.rebook')}
        className="rounded-full border border-line px-3 py-2 active:opacity-60">
        <Text className="text-sm font-medium text-ink">{t('bookings.rebook')}</Text>
      </Pressable>
    </View>
  );
}
