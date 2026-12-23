import { getMonthShortLabel, getWeekdayLong, toDateKey } from '@/components/calendar/date-utils';
import i18n from '@/lib/i18n';
import type { Sale, SaleItem } from '@/lib/sales';

/** Amount in the app language, for example "€ 124,50" in Dutch. */
export function formatEuro(value: number) {
  return new Intl.NumberFormat(i18n.language, { style: 'currency', currency: 'EUR' }).format(value);
}

export function formatClockTime(date: Date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Today, yesterday, or the weekday and date. The year shows only when it is not this year. */
export function formatSaleDay(date: Date, now = new Date()) {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (toDateKey(date) === toDateKey(now)) return i18n.t('calendar.today');
  if (toDateKey(date) === toDateKey(yesterday)) return i18n.t('order.yesterday');
  const weekday = getWeekdayLong(date);
  const year = date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`;
  return `${weekday.charAt(0).toLocaleUpperCase()}${weekday.slice(1)} ${date.getDate()} ${getMonthShortLabel(date.getMonth())}${year}`;
}

export function formatSaleMoment(date: Date) {
  return i18n.t('order.at', { day: formatSaleDay(date), time: formatClockTime(date) });
}

type PersonName = { first_name?: string | null; last_name?: string | null } | null | undefined;
const fullName = (person: PersonName) => `${person?.first_name ?? ''} ${person?.last_name ?? ''}`.trim();

/** The client, else the name on the booking, else what kind of sale it was. */
export function saleClientName(sale: Sale) {
  const booked = sale.orders.flatMap((order) => order.order_item).find((item) => fullName(item.appointment?.booked_contact));
  const name = fullName(sale.order.client) || fullName(booked?.appointment?.booked_contact);
  if (name) return name;
  if (sale.order.client) return i18n.t('calendar.unknownClient');
  return i18n.t(sale.appointmentId ? 'calendar.walkIn' : 'order.noClient');
}

export function saleItemName(item: SaleItem, withVariant = true) {
  const service = item.service?.name;
  const variant = item.service_variant?.name;
  if (service) return withVariant && variant && variant !== service ? `${service} · ${variant}` : service;
  return item.product?.name ?? variant ?? '—';
}
