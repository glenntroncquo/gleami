import { orderCollected, soldProducts, visitBill, type BillLine, type LinkedOrder } from '@/lib/appointment-payment-state';

type Named = { name: string | null } | null;

export type SaleItem = BillLine & {
  id: string;
  appointment_id: string | null;
  /** Holds the name given at booking, also when there is no client record (a walk-in). */
  appointment?: { booked_contact: { first_name?: string | null; last_name?: string | null } | null } | null;
  service: Named;
  service_variant: Named;
  product: Named;
};

export type SalePayment = {
  id: string;
  payment_method: string | null;
  amount: number | null;
  amount_gross: number | null;
  status: string | null;
  payment_status: string | null;
  paid_at: string | null;
};

export type SaleOrder = Omit<LinkedOrder, 'payment' | 'order_item'> & {
  order_number: string | null;
  date: string | null;
  client: { id: string; first_name: string | null; last_name: string | null } | null;
  order_item: SaleItem[];
  payment: SalePayment[];
};

export type SaleStatus = 'paid' | 'partial' | 'unpaid' | 'refunded' | 'return';

/** One bill as the salon sees it: a visit, or a loose order without a visit. */
export type Sale = {
  key: string;
  /** The largest order, which stands for the bill. */
  order: SaleOrder;
  /** What was sold: the treatments once, plus products from every order. */
  items: SaleItem[];
  /** Every order on this bill, oldest first. */
  orders: SaleOrder[];
  appointmentId: string | null;
  soldAt: Date;
  bill: number;
  open: number;
  /** The bill minus refunds. Used for day totals. */
  net: number;
  status: SaleStatus;
  /** Payments that were really taken, including ones refunded later. */
  payments: SalePayment[];
};

const cents = (value: number | null | undefined) => Math.round(Number(value ?? 0) * 100) / 100;
const lower = (value: string | null | undefined) => String(value ?? '').toLowerCase();

/** `order.created_at` is UTC without an offset, which JS would otherwise read as local time. */
export function parseTimestamp(value: string): Date {
  const iso = value.replace(' ', 'T');
  return new Date(/(Z|[+-]\d{2}(:?\d{2})?)$/i.test(iso) ? iso : `${iso}Z`);
}

export function isRefunded(payment: SalePayment) {
  return lower(payment.status) === 'refunded' || lower(payment.payment_status) === 'refunded';
}

function wasTaken(payment: SalePayment) {
  if (isRefunded(payment)) return true;
  const status = lower(payment.status);
  if (status === 'failed' || status === 'canceled') return false;
  return ['succeeded', 'success', 'completed', 'partially_refunded'].includes(status) || lower(payment.payment_status) === 'paid';
}

export const paymentAmount = (payment: SalePayment) => cents(payment.amount ?? payment.amount_gross);

export function orderAppointmentId(order: SaleOrder): string | null {
  return order.order_item.find((item) => item.appointment_id)?.appointment_id ?? null;
}

function toSale(key: string, unsorted: SaleOrder[]): Sale {
  const orders = [...unsorted].sort(
    (a, b) => parseTimestamp(a.created_at).getTime() - parseTimestamp(b.created_at).getTime() || a.id.localeCompare(b.id)
  );
  const first = orders[0];
  const order = orders.reduce((best, next) => (cents(next.total_amount) > cents(best.total_amount) ? next : best));
  const bill = orders.length === 1 ? cents(order.total_amount) : visitBill(orders);
  const collected = cents(orders.reduce((sum, item) => sum + orderCollected(item), 0));
  const payments = orders.flatMap((item) => item.payment).filter(wasTaken);
  const refunded = cents(payments.filter(isRefunded).reduce((sum, payment) => sum + paymentAmount(payment), 0));
  const open = Math.max(0, cents(bill - collected - refunded));

  let status: SaleStatus = 'paid';
  if (bill < 0) status = 'return';
  else if (open > 0) status = collected > 0 ? 'partial' : 'unpaid';
  else if (refunded > 0 && collected <= 0) status = 'refunded';

  return {
    key,
    order,
    items: orders.length === 1 ? order.order_item : [...order.order_item.filter((item) => !item.product_id), ...soldProducts(orders)],
    orders,
    appointmentId: orderAppointmentId(order),
    soldAt: parseTimestamp(first.date ?? first.created_at),
    bill,
    open,
    net: cents(bill - Math.min(refunded, Math.max(0, bill))),
    status,
    payments,
  };
}

/** Groups orders into bills, newest first. */
export function buildSales(orders: SaleOrder[]): Sale[] {
  const groups = new Map<string, Map<string, SaleOrder>>();
  orders.forEach((order) => {
    const key = orderAppointmentId(order) ?? order.id;
    const group = groups.get(key) ?? new Map<string, SaleOrder>();
    group.set(order.id, order);
    groups.set(key, group);
  });
  return [...groups].map(([key, group]) => toSale(key, [...group.values()])).sort((a, b) => b.soldAt.getTime() - a.soldAt.getTime());
}

/**
 * Bills for one page of orders. A bill belongs to the page holding its oldest
 * order, so a visit paid in parts shows once however the pages are cut.
 */
export function salesForPage(page: SaleOrder[], siblings: SaleOrder[]): Sale[] {
  const pageIds = new Set(page.map((order) => order.id));
  return buildSales([...page, ...siblings]).filter((sale) => pageIds.has(sale.orders[0].id));
}

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

export type SaleDay = { key: string; date: Date; total: number | null; data: Sale[] };

/**
 * `loadedFrom` is the oldest order loaded so far when more pages remain. Days at
 * or before it can still gain bills, so their total stays hidden.
 */
export function groupSalesByDay(sales: Sale[], loadedFrom: Date | null): SaleDay[] {
  const days = new Map<string, SaleDay>();
  sales.forEach((sale) => {
    const key = dayKey(sale.soldAt);
    const day = days.get(key) ?? { key, date: sale.soldAt, total: 0, data: [] };
    day.data.push(sale);
    day.total = cents((day.total ?? 0) + sale.net);
    days.set(key, day);
  });
  const cutoff = loadedFrom ? new Date(loadedFrom.getFullYear(), loadedFrom.getMonth(), loadedFrom.getDate() + 1).getTime() : null;
  return [...days.values()].map((day) => (cutoff != null && day.date.getTime() < cutoff ? { ...day, total: null } : day));
}
