begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(6);

insert into public.company (id, name) values ('10000000-0000-4000-b000-000000000001', 'Stock Test Salon');
insert into public.location (id, company_id, name, is_primary)
values ('10000000-0000-4000-c000-000000000001', '10000000-0000-4000-b000-000000000001', 'Stock Test Location', true);
insert into public.product (id, company_id, name, stock_qty, created_at) values
  ('10000000-0000-4000-f000-000000000001', '10000000-0000-4000-b000-000000000001', 'Shampoo', 10, now()),
  ('10000000-0000-4000-f000-000000000002', '10000000-0000-4000-b000-000000000001', 'Conditioner', 4, now());
insert into public."order" (id, company_id, location_id)
values ('10000000-0000-4000-a100-000000000001', '10000000-0000-4000-b000-000000000001', '10000000-0000-4000-c000-000000000001');

insert into public.order_item (id, order_id, company_id, location_id, product_id, quantity)
values ('10000000-0000-4000-a200-000000000001', '10000000-0000-4000-a100-000000000001',
        '10000000-0000-4000-b000-000000000001', '10000000-0000-4000-c000-000000000001',
        '10000000-0000-4000-f000-000000000001', 3);

select is((select stock_qty from public.product where id = '10000000-0000-4000-f000-000000000001'), 10::numeric,
  'an open line leaves on-hand stock unchanged');
select is(
  (select committed from public.inventory_level il join public.product_variant v on v.id = il.variant_id
   where v.product_id = '10000000-0000-4000-f000-000000000001'),
  3::numeric,
  'an open line commits stock'
);

update public.order_item set quantity = 5 where id = '10000000-0000-4000-a200-000000000001';
select is(
  (select committed from public.inventory_level il join public.product_variant v on v.id = il.variant_id
   where v.product_id = '10000000-0000-4000-f000-000000000001'),
  5::numeric,
  'raising the quantity commits the difference'
);

delete from public.order_item where id = '10000000-0000-4000-a200-000000000001';
select is(
  (select committed from public.inventory_level il join public.product_variant v on v.id = il.variant_id
   where v.product_id = '10000000-0000-4000-f000-000000000001'),
  0::numeric,
  'removing the line releases committed stock'
);

insert into public.order_item (id, order_id, company_id, location_id, product_id, quantity)
values ('10000000-0000-4000-a200-000000000002', '10000000-0000-4000-a100-000000000001',
        '10000000-0000-4000-b000-000000000001', '10000000-0000-4000-c000-000000000001',
        '10000000-0000-4000-f000-000000000002', 6);
select is((select stock_qty from public.product where id = '10000000-0000-4000-f000-000000000002'), 4::numeric,
  'selling more than stock does not clamp on hand before finalize');

select ok(
  not has_function_privilege('authenticated', 'private.order_item_commit_stock()', 'execute'),
  'API roles cannot call the trigger function directly'
);

select * from finish();
rollback;
