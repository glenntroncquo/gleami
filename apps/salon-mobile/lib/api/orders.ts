import { appointmentPaymentStatuses, type BillLine, type PaymentHistoryItem } from '@/lib/appointment-payment-state';
import { buildSales, orderAppointmentId, parseTimestamp, salesForPage, type Sale, type SaleOrder } from '@/lib/sales';
import { supabase } from '@/lib/supabase';

/** Live `order.location_id` predates the generated snapshot in this repo. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const live = supabase as any;

const SALE_SELECT = `
  id, order_number, date, created_at, total_amount, amount_paid, payment_status,
  client:client_id ( id, first_name, last_name ),
  order_item (
    id, quantity, unit_price, total, discount_amount, appointment_id, appointment_segment_id, product_id,
    appointment:appointment_id ( booked_contact ),
    service:service_id ( name ),
    service_variant:service_variant_id ( name ),
    product:product_id ( name )
  ),
  payment ( id, payment_method, amount, amount_gross, status, payment_status, paid_at )
`;

export const SALES_PAGE_SIZE = 50;
/** PostgREST returns at most this many rows per request. */
const MAX_ROWS = 1000;
const ID_CHUNK = 100;

function chunks<T>(values: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(values.length / size) }, (_, index) => values.slice(index * size, (index + 1) * size));
}

/** Other orders for the same visits. Paying the rest of a bill creates a new order. */
async function fetchSiblingOrders(companyId: string, orders: SaleOrder[]): Promise<SaleOrder[]> {
  const known = new Set(orders.map((order) => order.id));
  const visits = [...new Set(orders.map(orderAppointmentId).filter((id): id is string => !!id))];
  const links = await Promise.all(
    chunks(visits, ID_CHUNK).map(async (ids) => {
      const { data, error } = await live.from('order_item').select('order_id').eq('company_id', companyId).in('appointment_id', ids);
      if (error) throw error;
      return (data ?? []) as { order_id: string }[];
    })
  );
  const missing = [...new Set(links.flat().map((link) => link.order_id))].filter((id) => !known.has(id));
  const rows = await Promise.all(
    chunks(missing, ID_CHUNK).map(async (ids) => {
      const { data, error } = await live.from('order').select(SALE_SELECT).eq('company_id', companyId).in('id', ids);
      if (error) throw error;
      return (data ?? []) as SaleOrder[];
    })
  );
  return rows.flat();
}

export type SalesPage = { sales: Sale[]; rowCount: number; hasMore: boolean; oldest: Date | null };

/** Bills for a range of orders, newest first, optionally for clients whose name matches. */
export async function fetchSalesPage(args: {
  companyId: string;
  locationId: string;
  offset?: number;
  limit?: number;
  search?: string;
}): Promise<SalesPage> {
  const offset = args.offset ?? 0;
  const limit = Math.min(args.limit ?? SALES_PAGE_SIZE, MAX_ROWS);
  // These characters are syntax in a PostgREST filter.
  const words = (args.search ?? '').replace(/[%_*,()"\\]/g, ' ').trim().split(/\s+/).filter(Boolean);

  let query = live
    .from('order')
    .select(words.length ? SALE_SELECT.replace('client:client_id', 'client:client_id!inner') : SALE_SELECT)
    .eq('company_id', args.companyId)
    .eq('location_id', args.locationId);
  words.forEach((word) => {
    query = query.or(`first_name.ilike.%${word}%,last_name.ilike.%${word}%`, { referencedTable: 'client' });
  });
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;

  const orders = (data ?? []) as SaleOrder[];
  const siblings = await fetchSiblingOrders(args.companyId, orders);
  const last = orders[orders.length - 1];
  return {
    sales: salesForPage(orders, siblings),
    rowCount: orders.length,
    hasMore: orders.length === limit,
    oldest: last ? parseTimestamp(last.created_at) : null,
  };
}

/** Every bill with money left to collect, however old. */
export async function fetchOpenSales(companyId: string, locationId: string): Promise<Sale[]> {
  const orders: SaleOrder[] = [];
  for (let offset = 0; ; offset += MAX_ROWS) {
    const { data, error } = await live
      .from('order')
      .select(SALE_SELECT)
      .eq('company_id', companyId)
      .eq('location_id', locationId)
      .gt('total_amount', 0)
      .or('payment_status.is.null,payment_status.neq.paid')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + MAX_ROWS - 1);
    if (error) throw error;
    orders.push(...((data ?? []) as SaleOrder[]));
    if ((data ?? []).length < MAX_ROWS) break;
  }
  const siblings = await fetchSiblingOrders(companyId, orders);
  return buildSales([...orders, ...siblings]).filter((sale) => sale.open > 0);
}

/** The full bill that an order belongs to. */
export async function fetchSale(companyId: string, orderId: string): Promise<Sale | null> {
  const { data, error } = await live.from('order').select(SALE_SELECT).eq('company_id', companyId).eq('id', orderId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const order = data as SaleOrder;
  return buildSales([order, ...(await fetchSiblingOrders(companyId, [order]))])[0] ?? null;
}

export { normalizePaymentStatus } from '@/lib/appointment-payment-state';
export type { AppointmentPaymentInfo, AppointmentPaymentStatus } from '@/lib/appointment-payment-state';

const ORDER_LINK_SELECT = 'appointment_id, appointment_segment_id, order:order_id ( id, payment_status, amount_paid, total_amount, created_at )';

/** Linked orders, with payment rows and sold lines attached when those reads succeed. */
export async function fetchAppointmentPaymentItems(companyId: string, appointmentIds: string[]): Promise<PaymentHistoryItem[]> {
  if (!appointmentIds.length) return [];
  const { data, error } = await supabase
    .from('order_item')
    .select(ORDER_LINK_SELECT)
    .eq('company_id', companyId)
    .in('appointment_id', appointmentIds);
  if (error) throw error;
  const items = (data ?? []) as PaymentHistoryItem[];
  const orderIds = [...new Set(items.flatMap(item => {
    if (!item.order) return [];
    return (Array.isArray(item.order) ? item.order : [item.order]).map(order => order.id);
  }))];
  if (!orderIds.length) return items;
  const [{ data: payments, error: paymentError }, { data: lines }] = await Promise.all([
    supabase
    .from('payment')
    .select('id, order_id, status, payment_status, amount_gross, payment_method, paid_at')
    .eq('company_id', companyId)
    .in('order_id', orderIds),
    // Products are not linked to the visit itself, so they are read through the order.
    supabase
      .from('order_item')
      .select('order_id, product_id, appointment_segment_id, quantity, unit_price, discount_amount, total, product:product_id ( name )')
      .eq('company_id', companyId)
      .in('order_id', orderIds),
  ]);
  if (paymentError || !payments) return items;
  const linesByOrder = new Map<string, BillLine[]>();
  ((lines ?? []) as unknown as (BillLine & { order_id: string })[]).forEach(line => {
    linesByOrder.set(line.order_id, [...(linesByOrder.get(line.order_id) ?? []), line]);
  });
  const byOrder = new Map<string, Array<{ id: string; status: string | null; payment_status: string | null; amount: number | null; amount_gross: number | null; payment_method: string | null; paid_at: string | null }>>();
  payments.forEach(payment => {
    if (!payment.order_id) return;
    const row = {
      id: payment.id,
      status: payment.status,
      payment_status: payment.payment_status,
      amount: payment.amount_gross,
      amount_gross: payment.amount_gross,
      payment_method: payment.payment_method,
      paid_at: payment.paid_at,
    };
    byOrder.set(payment.order_id, [...(byOrder.get(payment.order_id) ?? []), row]);
  });
  return items.map(item => {
    if (!item.order) return item;
    const orders = (Array.isArray(item.order) ? item.order : [item.order]).map(order => ({ ...order, payment: byOrder.get(order.id) ?? order.payment ?? [], order_item: linesByOrder.get(order.id) ?? [] }));
    return { ...item, order: Array.isArray(item.order) ? orders : orders[0] };
  });
}

/** Read linked service orders. A failed payment read still keeps the order status. */
export async function fetchAppointmentPaymentStatuses(companyId: string, appointmentIds: string[]) {
  return appointmentPaymentStatuses(appointmentIds, await fetchAppointmentPaymentItems(companyId, appointmentIds));
}
