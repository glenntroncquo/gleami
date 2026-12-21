import type { Order, OrderPayment } from "@/lib/api/orders/queries";

export type DayBookRefund = {
  id: string;
  payment_id: string;
  order_id: string | null;
  amount: number;
  refunded_at: string | null;
  status: string | null;
  locked_at?: string | null;
};

export type DayBookCorrection = {
  id: string;
  original_payment_id: string | null;
  original_business_date: string;
  correction_date: string;
  reason: string;
  amount_delta: number;
  payment_method: string | null;
  invoice_number: string | null;
  vat_split?: Record<string, number> | null;
};

export type DayBookPaymentLine = OrderPayment & {
  order: Order;
};

export type DayBookOrderGroup = {
  order: Order;
  payments: DayBookPaymentLine[];
  refunds: DayBookRefund[];
  unpaid: boolean;
};

export type DayBookDayGroup = {
  date: string;
  orders: DayBookOrderGroup[];
  corrections: DayBookCorrection[];
  total: number;
};

export function businessDate(iso: string | null | undefined, timeZone: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function monthDates(month: Date): string[] {
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const last = new Date(year, monthIndex + 1, 0).getDate();
  return Array.from({ length: last }, (_, index) => {
    const day = String(index + 1).padStart(2, "0");
    const mon = String(monthIndex + 1).padStart(2, "0");
    return `${year}-${mon}-${day}`;
  });
}

export function paymentAmount(payment: { amount?: number | null; amount_gross?: number | null }) {
  return Number(payment.amount ?? payment.amount_gross ?? 0);
}

export function dayGroupAmount(group: DayBookOrderGroup) {
  const paid = group.payments.reduce((sum, payment) => sum + paymentAmount(payment), 0);
  const refunded = group.refunds.reduce((sum, refund) => sum + money(refund.amount), 0);
  return paid - refunded;
}

export function dayGroupMethods(group: DayBookOrderGroup) {
  return [
    ...new Set(
      group.payments
        .map((payment) => payment.payment_method)
        .filter((method): method is string => Boolean(method)),
    ),
  ];
}

export function ticketPaymentDates(order: Order, timeZone: string) {
  const dates = new Set<string>();
  for (const payment of order.payment || []) {
    if (!paymentCountsInDayBook(order, payment)) continue;
    const date = businessDate(payment.paid_at, timeZone);
    if (date) dates.add(date);
  }
  return [...dates].sort();
}

export function otherTicketPaymentDates(order: Order, dayDate: string, timeZone: string) {
  return ticketPaymentDates(order, timeZone).filter((date) => date !== dayDate);
}

export function ticketPayments(order: Order, timeZone: string) {
  return (order.payment || [])
    .filter((payment) => paymentCountsInDayBook(order, payment))
    .map((payment) => ({
      id: payment.id,
      amount: paymentAmount(payment),
      date: businessDate(payment.paid_at, timeZone),
      paidAt: payment.paid_at,
    }))
    .filter((payment) => Boolean(payment.date))
    .sort((left, right) => String(left.paidAt).localeCompare(String(right.paidAt)));
}

function money(value: number | string | null | undefined) {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount : 0;
}

export function vatIncludedInGross(gross: number, rate: number) {
  if (!rate) return 0;
  return gross - gross / (1 + rate / 100);
}

export function orderVatForAmount(order: Order, amount: number) {
  const total = money(order.total_amount);
  const tax = money(order.tax_amount);
  if (total <= 0 || amount === 0) return 0;
  return tax * (amount / total);
}

export function correctionVat(split: Record<string, number> | null | undefined) {
  if (!split) return 0;
  return Object.entries(split).reduce((sum, [rate, gross]) => {
    return sum + vatIncludedInGross(money(gross), money(rate));
  }, 0);
}

export function dayBookVat(days: DayBookDayGroup[]) {
  return days.reduce((sum, day) => {
    const paymentVat = day.orders.reduce((orderSum, group) => {
      const paidVat = group.payments.reduce(
        (paymentSum, payment) => paymentSum + orderVatForAmount(group.order, paymentAmount(payment)),
        0,
      );
      const refundVat = group.refunds.reduce(
        (refundSum, refund) => refundSum + orderVatForAmount(group.order, money(refund.amount)),
        0,
      );
      return orderSum + paidVat - refundVat;
    }, 0);
    const correctionTax = day.corrections.reduce(
      (correctionSum, correction) => correctionSum + correctionVat(correction.vat_split),
      0,
    );
    return sum + paymentVat + correctionTax;
  }, 0);
}

export function paymentCountsInDayBook(order: Order, payment: OrderPayment) {
  const status = (payment.status || "").toLowerCase();
  if (!["succeeded", "refunded", "partially_refunded"].includes(status) && payment.payment_status !== "paid") {
    return false;
  }
  if ((payment.payment_method || "").toLowerCase() === "invoice") return false;
  if (order.convert_to_invoice) return false;
  return Boolean(payment.paid_at);
}

export function groupDayBook(input: {
  month: Date;
  timeZone: string;
  orders: Order[];
  refunds: DayBookRefund[];
  corrections: DayBookCorrection[];
  paymentMethods?: string[];
}): DayBookDayGroup[] {
  const days = monthDates(input.month);
  const byDate = new Map<string, DayBookDayGroup>(
    days.map((date) => [date, { date, orders: [], corrections: [], total: 0 }]),
  );

  const ordersById = new Map(input.orders.map((order) => [order.id, order]));

  for (const order of input.orders) {
    if (order.convert_to_invoice) continue;
    const payments = order.payment || [];
    const booked = payments.filter((payment) => paymentCountsInDayBook(order, payment));
    const succeeded = booked.filter((payment) => {
      if (!input.paymentMethods || input.paymentMethods.length === 0) return true;
      return input.paymentMethods.includes(payment.payment_method || "");
    });
    if (booked.length === 0) {
      if (input.paymentMethods && input.paymentMethods.length > 0) continue;
      const date = businessDate(order.date || order.created_at, input.timeZone);
      const group = date ? byDate.get(date) : undefined;
      if (group) {
        group.orders.push({ order, payments: [], refunds: [], unpaid: true });
      }
      continue;
    }
    if (succeeded.length === 0) continue;

    const paymentsByDate = new Map<string, DayBookPaymentLine[]>();
    for (const payment of succeeded) {
      const date = businessDate(payment.paid_at, input.timeZone);
      if (!date || !byDate.has(date)) continue;
      const list = paymentsByDate.get(date) ?? [];
      list.push({ ...payment, order });
      paymentsByDate.set(date, list);
    }
    for (const [date, dayPayments] of paymentsByDate) {
      const group = byDate.get(date);
      if (!group) continue;
      group.orders.push({
        order,
        payments: dayPayments,
        refunds: [],
        unpaid: false,
      });
      group.total += dayPayments.reduce((sum, payment) => sum + paymentAmount(payment), 0);
    }
  }

  for (const refund of input.refunds) {
    if (refund.status !== "succeeded" || !refund.refunded_at) continue;
    const date = businessDate(refund.refunded_at, input.timeZone);
    const group = date ? byDate.get(date) : undefined;
    if (!group) continue;
    const order = refund.order_id ? ordersById.get(refund.order_id) : undefined;
    if (!order) continue;
    let orderGroup = group.orders.find((row) => row.order.id === order.id);
    if (!orderGroup) {
      orderGroup = { order, payments: [], refunds: [], unpaid: false };
      group.orders.push(orderGroup);
    }
    orderGroup.refunds.push(refund);
    group.total -= Number(refund.amount || 0);
  }

  for (const correction of input.corrections) {
    const group = byDate.get(correction.correction_date);
    if (!group) continue;
    group.corrections.push(correction);
    group.total += Number(correction.amount_delta || 0);
  }

  return days.map((date) => byDate.get(date)!);
}
