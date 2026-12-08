import { appointmentInstant, type MyAppointment } from '@/src/api/appointments';
import { t } from '@/src/i18n';

const LOCALE = 'nl-BE';

export function isUpcoming(appointment: MyAppointment, now: Date): boolean {
  return !appointment.isCanceled && appointmentInstant(appointment.startsAt) >= now;
}

export function durationMinutes(appointment: MyAppointment): number {
  const ms = appointmentInstant(appointment.endsAt).getTime() - appointmentInstant(appointment.startsAt).getTime();
  return Math.max(0, Math.round(ms / 60_000));
}

/** "do 8 okt 2026 om 10:00", in the salon's timezone. */
export function appointmentWhen(appointment: MyAppointment): string {
  const timeZone = appointment.locationTimezone ?? undefined;
  const instant = appointmentInstant(appointment.startsAt);
  const date = new Intl.DateTimeFormat(LOCALE, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  })
    .format(instant)
    .replace(/\.$/, '');
  const time = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone }).format(instant);
  return `${date} ${t('bookings.at')} ${time}`;
}

export function itemCountLabel(count: number): string {
  return t(count === 1 ? 'bookings.item' : 'bookings.items', { count });
}
