import {
  correctionVat,
  dayBookVat,
  dayGroupAmount,
  dayGroupMethods,
  groupDayBook,
  otherTicketPaymentDates,
  ticketPayments,
  orderVatForAmount,
} from "./group";
import type { Order } from "@/lib/api/orders/queries";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const order: Order = {
  id: "order-1",
  order_number: "ORD-1",
  created_at: "2026-12-01T10:00:00Z",
  date: "2026-12-01T10:00:00Z",
  subtotal: 50,
  tax_amount: 0,
  total_amount: 50,
  amount_paid: 20,
  payment_status: "partially_paid",
  status: "pending",
  client_id: null,
  company_id: "c1",
  receipt_number: "1",
  order_item: [],
  payment: [
    {
      id: "pay-1",
      payment_method: "cash",
      amount: 20,
      amount_gross: 20,
      status: "succeeded",
      paid_at: "2026-12-01T10:00:00Z",
      payment_status: "paid",
      created_at: "2026-12-01T10:00:00Z",
    },
    {
      id: "pay-2",
      payment_method: "card",
      amount: 30,
      amount_gross: 30,
      status: "succeeded",
      paid_at: "2026-12-10T10:00:00Z",
      payment_status: "paid",
      created_at: "2026-12-10T10:00:00Z",
    },
  ],
};

const days = groupDayBook({
  month: new Date("2026-12-15T00:00:00"),
  timeZone: "Europe/Brussels",
  orders: [order],
  refunds: [],
  corrections: [],
});
const day1 = days.find((day) => day.date === "2026-12-01");
const day10 = days.find((day) => day.date === "2026-12-10");
assert(
  JSON.stringify(day1?.orders[0]?.payments.map((payment) => payment.id)) === JSON.stringify(["pay-1"]),
  "day 1 keeps the first payment",
);
assert(
  JSON.stringify(day10?.orders[0]?.payments.map((payment) => payment.id)) === JSON.stringify(["pay-2"]),
  "day 10 keeps the later payment",
);
assert(days.length === 31, "December has 31 day rows");
assert(day1?.orders[0] && dayGroupAmount(day1.orders[0]) === 20, "day 1 amount is that day's payment");
assert(
  JSON.stringify(day1?.orders[0] ? dayGroupMethods(day1.orders[0]) : []) === JSON.stringify(["cash"]),
  "day 1 methods stay on that day's payment",
);
assert(day10?.orders[0] && dayGroupAmount(day10.orders[0]) === 30, "day 10 amount is the later payment");
assert(
  JSON.stringify(day10?.orders[0] ? dayGroupMethods(day10.orders[0]) : []) === JSON.stringify(["card"]),
  "day 10 methods stay on the later payment",
);
assert(
  JSON.stringify(otherTicketPaymentDates(order, "2026-12-01", "Europe/Brussels")) ===
    JSON.stringify(["2026-12-10"]),
  "day 1 points to the later payment date",
);
assert(
  JSON.stringify(otherTicketPaymentDates(order, "2026-12-10", "Europe/Brussels")) ===
    JSON.stringify(["2026-12-01"]),
  "day 10 points back to the first payment date",
);
assert(
  JSON.stringify(ticketPayments(order, "Europe/Brussels").map((payment) => [payment.date, payment.amount])) ===
    JSON.stringify([
      ["2026-12-01", 20],
      ["2026-12-10", 30],
    ]),
  "ticket payments stay in paid order with their own amounts",
);

const taxedOrder: Order = {
  ...order,
  tax_amount: 10.5,
  total_amount: 60.5,
  order_item: [],
};
assert(
  Math.abs(orderVatForAmount(taxedOrder, 20) - 10.5 * (20 / 60.5)) < 0.001,
  "partial payment keeps a proportional VAT share",
);
assert(
  Math.abs(correctionVat({ "21.00": -1 }) - (-1 + 1 / 1.21)) < 0.001,
  "correction VAT follows the stored rate split",
);
assert(
  Math.abs(
    dayBookVat([
      {
        date: "2026-12-01",
        total: 20,
        corrections: [],
        orders: [
          {
            order: taxedOrder,
            payments: [{ ...order.payment[0], amount: 20, amount_gross: 20, order: taxedOrder }],
            refunds: [],
            unpaid: false,
          },
        ],
      },
    ]) - 10.5 * (20 / 60.5),
  ) < 0.001,
  "month VAT sums the booked payment share",
);
assert(
  dayGroupAmount({
    order,
    payments: [{ ...order.payment[0], amount: 20, amount_gross: 20, order }],
    refunds: [
      {
        id: "refund-1",
        payment_id: "pay-1",
        order_id: order.id,
        amount: 5,
        refunded_at: "2026-12-01T12:00:00Z",
        status: "succeeded",
      },
    ],
    unpaid: false,
  }) === 15,
  "day amount subtracts that day's refunds",
);
