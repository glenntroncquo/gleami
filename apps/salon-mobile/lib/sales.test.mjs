import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.startsWith('@/') ? new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href : specifier, context),
});
const { buildSales, groupSalesByDay, parseTimestamp, salesForPage } = await import('./sales.ts');

const payment = (amount, extra = {}) => ({ id: `p${amount}`, payment_method: 'cash', amount, amount_gross: amount, status: 'succeeded', payment_status: 'paid', paid_at: null, ...extra });
const order = (id, created_at, total, payments = [], extra = {}) => {
  const paid = payments.filter((p) => p.status === 'succeeded').reduce((sum, p) => sum + p.amount, 0);
  return {
    id, created_at, date: null, order_number: id, client: null, total_amount: total, amount_paid: paid,
    payment_status: paid >= total ? 'paid' : paid > 0 ? 'partially_paid' : 'unpaid',
    order_item: [{ id: `${id}-i`, appointment_id: extra.visit ?? null }], payment: payments,
  };
};

test('a visit paid in two checkouts is one settled bill', () => {
  const sales = buildSales([
    order('b', '2026-12-22T12:00:00', 100, [payment(40)], { visit: 'v' }),
    order('a', '2026-12-22T10:00:00', 100, [payment(60)], { visit: 'v' }),
  ]);
  assert.equal(sales.length, 1);
  assert.deepEqual([sales[0].bill, sales[0].open, sales[0].status, sales[0].payments.length], [100, 0, 'paid', 2]);
});

test('open is what is left of the bill, and pending payments do not count', () => {
  const [sale] = buildSales([order('a', '2026-12-22T10:00:00', 124.5, [payment(84.5), payment(40, { status: 'pending', payment_status: 'unpaid' })])]);
  assert.deepEqual([sale.open, sale.status, sale.payments.length], [40, 'partial', 1]);
});

test('refunds and returns are never open', () => {
  const [refund] = buildSales([order('a', '2026-12-22T10:00:00', 50, [payment(50, { status: 'refunded', payment_status: 'refunded' })])]);
  assert.deepEqual([refund.open, refund.status, refund.net], [0, 'refunded', 0]);
  const [back] = buildSales([order('r', '2026-12-22T10:00:00', -50)]);
  assert.deepEqual([back.open, back.status, back.net], [0, 'return', -50]);
});

test('a bill shows only on the page with its oldest order', () => {
  const first = order('a', '2026-12-20T10:00:00', 100, [payment(60)], { visit: 'v' });
  const second = order('b', '2026-12-22T10:00:00', 100, [payment(40)], { visit: 'v' });
  assert.equal(salesForPage([second], [first]).length, 0);
  assert.equal(salesForPage([first], [second])[0].open, 0);
});

test('totals stay hidden for days that are not fully loaded', () => {
  const sales = buildSales([order('a', '2026-12-22T12:00:00', 10), order('b', '2026-12-20T12:00:00', 20)]);
  assert.deepEqual(groupSalesByDay(sales, parseTimestamp('2026-12-20T12:00:00')).map((day) => day.total), [10, null]);
  assert.deepEqual(groupSalesByDay(sales, null).map((day) => day.total), [10, 20]);
});

test('timestamps without an offset are UTC', () => {
  assert.equal(parseTimestamp('2026-12-22 10:00:00.123').toISOString(), '2026-12-22T10:00:00.123Z');
  assert.equal(parseTimestamp('2026-12-22T10:00:00+00:00').toISOString(), '2026-12-22T10:00:00.000Z');
});

test('a product added at the second checkout joins the bill, and a repeated one counts once', () => {
  const visit = (id, created_at, products, payments) => {
    const total = 95 + products.reduce((sum, [, price]) => sum + price, 0);
    return {
      ...order(id, created_at, total, payments, { visit: 'v' }),
      order_item: [
        { id: `${id}-s`, appointment_id: 'v', product_id: null, total: 95 },
        ...products.map(([product_id, price]) => ({ id: `${id}-${product_id}`, appointment_id: null, product_id, total: price })),
      ],
    };
  };
  const [added] = buildSales([
    visit('a', '2026-12-22T10:00:00', [['oil', 30]], [payment(85)]),
    visit('b', '2026-12-22T11:00:00', [['brush', 10]], [payment(20)]),
  ]);
  assert.deepEqual([added.bill, added.open, added.items.length], [135, 30, 3]);
  const [repeated] = buildSales([
    visit('a', '2026-12-22T10:00:00', [['oil', 30]], [payment(85)]),
    visit('b', '2026-12-22T11:00:00', [['oil', 30]], [payment(40)]),
  ]);
  assert.deepEqual([repeated.bill, repeated.open], [125, 0]);
});
