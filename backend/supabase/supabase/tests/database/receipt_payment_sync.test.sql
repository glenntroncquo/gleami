begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(4);

insert into public.company (id, name) values ('31000000-0000-4000-b000-000000000001', 'Pay Salon');
insert into public.location (id, company_id, name, is_primary)
values ('31000000-0000-4000-c000-000000000001', '31000000-0000-4000-b000-000000000001', 'Pay Location', true);
insert into public.product (id, company_id, name, stock_qty, cost_price, price_gross, created_at)
values ('31000000-0000-4000-f000-000000000001', '31000000-0000-4000-b000-000000000001', 'Soap', 4, 2, 8, now());

insert into public."order" (id, company_id, location_id, total_amount, payment_status)
values ('31000000-0000-4000-a100-000000000001', '31000000-0000-4000-b000-000000000001', '31000000-0000-4000-c000-000000000001', 8, 'unpaid');
insert into public.order_item (id, order_id, company_id, location_id, product_id, quantity, unit_price, total)
values ('31000000-0000-4000-a200-000000000001', '31000000-0000-4000-a100-000000000001',
        '31000000-0000-4000-b000-000000000001', '31000000-0000-4000-c000-000000000001',
        '31000000-0000-4000-f000-000000000001', 1, 8, 8);

insert into public.payment (company_id, location_id, order_id, payment_method, amount, amount_gross, status, payment_status, paid_at)
values ('31000000-0000-4000-b000-000000000001', '31000000-0000-4000-c000-000000000001',
        '31000000-0000-4000-a100-000000000001', 'cash', 8, 8, 'succeeded', 'paid', now());

select is(
  (select payment_status from public."order" where id = '31000000-0000-4000-a100-000000000001'),
  'paid',
  'a succeeded cash payment marks the order paid'
);
select is(
  (select receipt_status from public."order" where id = '31000000-0000-4000-a100-000000000001'),
  'finalized',
  'a paid cash order finalizes without a remote webhook'
);
select is(
  (select receipt_number from public."order" where id = '31000000-0000-4000-a100-000000000001'),
  '1',
  'finalize issues the next gapless receipt number'
);

insert into public."order" (id, company_id, location_id, total_amount, payment_status)
values ('31000000-0000-4000-a100-000000000002', '31000000-0000-4000-b000-000000000001', '31000000-0000-4000-c000-000000000001', 8, 'unpaid');
insert into public.payment (company_id, location_id, order_id, payment_method, amount, amount_gross, status, payment_status)
values ('31000000-0000-4000-b000-000000000001', '31000000-0000-4000-c000-000000000001',
        '31000000-0000-4000-a100-000000000002', 'card', 8, 8, 'pending', 'unpaid');

select is(
  (select receipt_status from public."order" where id = '31000000-0000-4000-a100-000000000002'),
  'open',
  'a pending card payment leaves the receipt open'
);

select * from finish();
rollback;
