import { appointmentInstant, type MyAppointment } from '@/src/api/appointments';
import { useAuth } from '@/src/auth/auth-context';
import { openBooking } from '@/src/booking/navigation';
import { formatPrice } from '@/src/format';
import { useCancelMyAppointment, useMyAppointments } from '@/src/hooks/use-appointments';
import { t } from '@/src/i18n';
import { appointmentWhen, durationMinutes } from '@/src/lib/appointment-label';
import { brandColors } from '@/src/theme/colors';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import React from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ErrorState } from '@/src/components/screen-state';
import { SkeletonBlock } from '@/src/components/skeleton';

export default function AppointmentDetailScreen() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const appointments = useMyAppointments();
  const cancel = useCancelMyAppointment();
  const appointment = appointments.data?.find((item) => item.id === id);
  const upcoming = appointment ? !appointment.isCanceled && appointmentInstant(appointment.startsAt) >= new Date() : false;

  function confirmCancel(item: MyAppointment) {
    Alert.alert(t('bookings.cancelTitle'), t('bookings.cancelBody'), [
      { text: t('bookings.cancelKeep'), style: 'cancel' },
      {
        text: t('bookings.cancelConfirm'),
        style: 'destructive',
        onPress: () =>
          cancel.mutate(item.id, {
            onError: () => Alert.alert(t('states.errorTitle'), t('bookings.cancelError')),
          }),
      },
    ]);
  }

  return (
    <View className="flex-1 bg-white">
      {!user || appointments.isLoading ? (
        <View className="flex-1" style={{ paddingTop: insets.top }}>
          <SkeletonBlock style={{ height: 280 }} />
          <View className="gap-3 px-5 pt-6">
            <SkeletonBlock style={{ height: 28, width: 180, borderRadius: 8 }} />
            <SkeletonBlock style={{ height: 18, width: 120, borderRadius: 8 }} />
          </View>
        </View>
      ) : appointments.isError || !appointment ? (
        <View className="flex-1 justify-center">
          <ErrorState onRetry={() => appointments.refetch()} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }} showsVerticalScrollIndicator={false}>
          <View style={{ height: 280 }}>
            {appointment.locationImageUrl ? (
              <Image source={{ uri: appointment.locationImageUrl }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
            ) : (
              <View className="h-full w-full bg-line" />
            )}
            <View className="absolute inset-x-0 bottom-0 px-5 pb-5 pt-16" style={{ backgroundColor: 'rgba(7,29,67,0.35)' }}>
              <Text className="text-[32px] font-bold tracking-tight text-white">{appointment.locationName}</Text>
            </View>
            <Pressable
              onPress={() => router.back()}
              accessibilityRole="button"
              accessibilityLabel={t('common.back')}
              className="absolute left-4 h-11 w-11 items-center justify-center rounded-full bg-white/90"
              style={{ top: insets.top + 8 }}>
              <Ionicons name="chevron-back" size={22} color={brandColors.navy} />
            </Pressable>
          </View>
          <View className="px-5 pt-5">
            {appointment.isCanceled ? (
              <View className="mb-3 flex-row items-center self-start rounded-full bg-[#F43F5E] px-3 py-1.5">
                <Ionicons name="ban-outline" size={14} color="#fff" />
                <Text className="ml-1.5 text-sm font-semibold text-white">{t('bookings.canceled')}</Text>
              </View>
            ) : null}
            <Text className="text-[22px] font-bold tracking-tight text-ink">{appointmentWhen(appointment)}</Text>
            <Text className="mt-1 text-sm text-muted">{t('bookings.duration', { count: durationMinutes(appointment) })}</Text>
            <View className="mt-5 overflow-hidden rounded-2xl border border-line bg-white">
              <ActionRow icon="cart-outline" label={t('bookings.rebook')} onPress={() => openBooking(appointment.locationSlug)} />
              {upcoming ? (
                <ActionRow
                  icon="close-circle-outline"
                  label={cancel.isPending ? t('states.loading') : t('bookings.cancel')}
                  onPress={() => confirmCancel(appointment)}
                  disabled={cancel.isPending}
                />
              ) : null}
              <ActionRow
                icon="business-outline"
                label={t('bookings.venue')}
                onPress={() => router.push({ pathname: '/salon/[slug]', params: { slug: appointment.locationSlug } })}
                last
              />
            </View>
            <Text className="mb-3 mt-8 text-lg font-bold text-ink">{t('bookings.overview')}</Text>
            <View className="overflow-hidden rounded-2xl border border-line">
              {appointment.services.map((service, index) => (
                <View key={`${service}-${index}`} className="flex-row items-start justify-between border-b border-line px-4 py-3">
                  <View className="flex-1 pr-3">
                    <Text className="text-base text-ink">{service}</Text>
                    {index === 0 ? (
                      <Text className="mt-0.5 text-sm text-muted">{t('bookings.duration', { count: durationMinutes(appointment) })}</Text>
                    ) : null}
                  </View>
                  {appointment.services.length === 1 ? <Text className="text-base text-ink">{formatPrice(appointment.price)}</Text> : null}
                </View>
              ))}
              <View className="flex-row items-center justify-between px-4 py-3">
                <Text className="text-base font-semibold text-ink">{t('bookings.total')}</Text>
                <Text className="text-base font-semibold text-ink">{formatPrice(appointment.price)}</Text>
              </View>
            </View>
          </View>
        </ScrollView>
      )}
    </View>
  );
}

function ActionRow({
  icon,
  label,
  onPress,
  last = false,
  disabled = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  last?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      className={`flex-row items-center gap-3 px-4 py-3.5 active:bg-canvas ${last ? '' : 'border-b border-line'}`}>
      <View className="h-9 w-9 items-center justify-center rounded-full" style={{ backgroundColor: brandColors.blueTint }}>
        <Ionicons name={icon} size={18} color={brandColors.blue} />
      </View>
      <Text className="flex-1 text-base text-ink">{label}</Text>
      <Ionicons name="chevron-forward" size={18} color={brandColors.muted} />
    </Pressable>
  );
}
