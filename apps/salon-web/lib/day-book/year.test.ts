import { dayBookYearTotals, type DayBookYearPayment } from "./year";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const payment = (over: Partial<DayBookYearPayment>): DayBookYearPayment => ({
  id: "pay",
  payment_method: "cash",
  amount: 100,
  amount_gross: 100,
  status: "succeeded",
  payment_status: "paid",
  paid_at: "2026-12-01T10:00:00Z",
  created_at: "2026-12-01T10:00:00Z",
  order: { convert_to_invoice: false },
  ...over,
});

const input = {
  year: 2026,
  timeZone: "Europe/Brussels",
  payments: [
    payment({}),
    payment({ amount: 50, payment_method: "card" }),
    // 23:30 UTC on 30 November is already December in Brussels.
    payment({ amount: 30, paid_at: "2026-11-30T23:30:00Z" }),
    // Already 2027 in Brussels.
    payment({ amount: 999, paid_at: "2026-12-31T23:30:00Z" }),
    payment({ amount: 999, order: { convert_to_invoice: true } }),
    payment({ amount: 999, payment_method: "invoice" }),
    payment({ amount: 999, status: "pending", payment_status: "unpaid" }),
  ],
  refunds: [
    { id: "r1", order_id: "o", amount: 20, refunded_at: "2026-12-02T10:00:00Z", status: "succeeded" },
    { id: "r2", order_id: "o", amount: 999, refunded_at: "2026-12-02T10:00:00Z", status: "failed" },
  ],
  corrections: [{ id: "c1", correction_date: "2026-03-04", amount_delta: -5 }],
};

const months = dayBookYearTotals(input);
assert(months.length === 12, "a year has twelve months");
assert(months[11].total === 160, "December counts booked payments minus refunds");
assert(months[11].average === 160 / 3, "average divides by booked payments");
assert(months[10].total === 0 && months[10].average === null, "empty months have no average");
assert(months[2].total === -5, "corrections land in their own month");
assert(
  dayBookYearTotals({ ...input, paymentMethods: ["card"] })[11].total === 30,
  "the payment filter applies to payments",
);
