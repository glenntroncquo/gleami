begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(8);

insert into public.company (id, name) values ('30000000-0000-4000-b000-000000000001', 'Ledger Salon');
insert into public.location (id, company_id, name, is_primary)
values ('30000000-0000-4000-c000-000000000001', '30000000-0000-4000-b000-000000000001', 'Ledger Location', true);
insert into public.product (id, company_id, name, stock_qty, cost_price, price_gross, created_at)
values ('30000000-0000-4000-f000-000000000001', '30000000-0000-4000-b000-000000000001', 'Oil', 5, 3, 10, now());

select is(
  (select il.on_hand from public.inventory_level il
   join public.product_variant v on v.id = il.variant_id
   where v.product_id = '30000000-0000-4000-f000-000000000001'),
  5::numeric,
  'creating a product records an opening balance'
);

insert into public."order" (id, company_id, location_id, total_amount, payment_status)
values ('30000000-0000-4000-a100-000000000001', '30000000-0000-4000-b000-000000000001', '30000000-0000-4000-c000-000000000001', 20, 'unpaid');
insert into public.order_item (id, order_id, company_id, location_id, product_id, quantity, unit_price, total)
values ('30000000-0000-4000-a200-000000000001', '30000000-0000-4000-a100-000000000001',
        '30000000-0000-4000-b000-000000000001', '30000000-0000-4000-c000-000000000001',
        '30000000-0000-4000-f000-000000000001', 2, 10, 20);

select is(
  (select il.on_hand from public.inventory_level il join public.product_variant v on v.id = il.variant_id
   where v.product_id = '30000000-0000-4000-f000-000000000001'),
  5::numeric,
  'an open order does not reduce on hand'
);
select is(
  (select il.committed from public.inventory_level il join public.product_variant v on v.id = il.variant_id
   where v.product_id = '30000000-0000-4000-f000-000000000001'),
  2::numeric,
  'an open order commits the quantity'
);

update public."order" set payment_status = 'paid' where id = '30000000-0000-4000-a100-000000000001';

select is(
  (select receipt_status from public."order" where id = '30000000-0000-4000-a100-000000000001'),
  'finalized',
  'a paid order becomes a final receipt'
);
select is(
  (select receipt_number from public."order" where id = '30000000-0000-4000-a100-000000000001'),
  '1',
  'the first receipt number is 1'
);
select is(
  (select il.on_hand from public.inventory_level il join public.product_variant v on v.id = il.variant_id
   where v.product_id = '30000000-0000-4000-f000-000000000001'),
  3::numeric,
  'finalize writes the sale and releases committed stock'
);

select throws_ok(
  $$update public.order_item set quantity = 1 where id = '30000000-0000-4000-a200-000000000001'$$,
  '42501',
  'finalized receipt lines cannot be changed',
  'finalized lines are immutable'
);

select is(
  (select count(*)::integer from public.register where location_id = '30000000-0000-4000-c000-000000000001'),
  1,
  'creating a location creates its register'
);

select * from finish();
rollback;
