import {
  businessDate,
  paymentAmount,
  paymentCountsInDayBook,
  type DayBookCorrection,
  type DayBookRefund,
} from "./group";
import type { Order, OrderPayment } from "@/lib/api/orders/queries";

export type DayBookYearPayment = OrderPayment & {
  order: Pick<Order, "convert_to_invoice"> | null;
};

export type DayBookYearData = {
  payments: DayBookYearPayment[];
  refunds: Pick<DayBookRefund, "id" | "order_id" | "amount" | "refunded_at" | "status">[];
  corrections: Pick<DayBookCorrection, "id" | "correction_date" | "amount_delta">[];
};

export type DayBookMonthTotal = {
  total: number;
  average: number | null;
};

/** Twelve month totals, counted the same way as groupDayBook. */
export function dayBookYearTotals(
  input: DayBookYearData & {
    year: number;
    timeZone: string;
    paymentMethods?: string[];
  },
): DayBookMonthTotal[] {
  const totals = Array.from({ length: 12 }, () => ({ total: 0, count: 0 }));
  const monthOf = (date: string | null) =>
    date?.startsWith(`${input.year}-`) ? totals[Number(date.slice(5, 7)) - 1] : undefined;

  for (const payment of input.payments) {
    if (!payment.order || !paymentCountsInDayBook(payment.order as Order, payment)) continue;
    if (input.paymentMethods && !input.paymentMethods.includes(payment.payment_method || "")) {
      continue;
    }
    const month = monthOf(businessDate(payment.paid_at, input.timeZone));
    if (!month) continue;
    month.total += paymentAmount(payment);
    month.count += 1;
  }

  for (const refund of input.refunds) {
    if (refund.status !== "succeeded" || !refund.order_id) continue;
    const month = monthOf(businessDate(refund.refunded_at, input.timeZone));
    if (month) month.total -= Number(refund.amount || 0);
  }

  for (const correction of input.corrections) {
    const month = monthOf(correction.correction_date);
    if (month) month.total += Number(correction.amount_delta || 0);
  }

  return totals.map(({ total, count }) => ({
    total,
    average: count > 0 ? total / count : null,
  }));
}
