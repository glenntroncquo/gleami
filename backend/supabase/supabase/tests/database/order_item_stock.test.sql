begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(12);

insert into public.company (id, name) values ('10000000-0000-4000-b000-000000000001', 'Stock Test Salon');
insert into public.location (id, company_id, name)
values ('10000000-0000-4000-c000-000000000001', '10000000-0000-4000-b000-000000000001', 'Stock Test Location');
insert into public.product (id, company_id, name, stock_qty, created_at) values
  ('10000000-0000-4000-f000-000000000001', '10000000-0000-4000-b000-000000000001', 'Shampoo', 10, now()),
  ('10000000-0000-4000-f000-000000000002', '10000000-0000-4000-b000-000000000001', 'Conditioner', 4, now());
insert into public."order" (id, company_id, location_id)
values ('10000000-0000-4000-a100-000000000001', '10000000-0000-4000-b000-000000000001', '10000000-0000-4000-c000-000000000001');

create temp view stock as
  select
    (select stock_qty from public.product where id = '10000000-0000-4000-f000-000000000001') as shampoo,
    (select stock_qty from public.product where id = '10000000-0000-4000-f000-000000000002') as conditioner;

insert into public.order_item (id, order_id, company_id, location_id, product_id, quantity)
values ('10000000-0000-4000-a200-000000000001', '10000000-0000-4000-a100-000000000001',
        '10000000-0000-4000-b000-000000000001', '10000000-0000-4000-c000-000000000001',
        '10000000-0000-4000-f000-000000000001', 3);
select is((select shampoo from stock), 7::numeric, 'insert takes the quantity from stock');

update public.order_item set quantity = 5 where id = '10000000-0000-4000-a200-000000000001';
select is((select shampoo from stock), 5::numeric, 'raising the quantity takes the difference');

update public.order_item set quantity = 1 where id = '10000000-0000-4000-a200-000000000001';
select is((select shampoo from stock), 9::numeric, 'lowering the quantity gives the difference back');

update public.order_item set updated_at = now() where id = '10000000-0000-4000-a200-000000000001';
select is((select shampoo from stock), 9::numeric, 'editing other columns leaves stock alone');

update public.order_item set quantity = 1 where id = '10000000-0000-4000-a200-000000000001';
select is((select shampoo from stock), 9::numeric, 'setting the same quantity leaves stock alone');

update public.order_item
set product_id = '10000000-0000-4000-f000-000000000002', quantity = 2
where id = '10000000-0000-4000-a200-000000000001';
select is((select shampoo from stock), 10::numeric, 'swapping product restores the old product');
select is((select conditioner from stock), 2::numeric, 'swapping product takes from the new product');

delete from public.order_item where id = '10000000-0000-4000-a200-000000000001';
select is((select conditioner from stock), 4::numeric, 'delete restores stock');

insert into public.order_item (id, order_id, company_id, location_id, product_id, quantity)
values ('10000000-0000-4000-a200-000000000002', '10000000-0000-4000-a100-000000000001',
        '10000000-0000-4000-b000-000000000001', '10000000-0000-4000-c000-000000000001',
        '10000000-0000-4000-f000-000000000002', 6);
select is((select conditioner from stock), 0::numeric, 'selling more than stock clamps at 0');

insert into public.order_item (id, order_id, company_id, location_id, quantity)
values ('10000000-0000-4000-a200-000000000003', '10000000-0000-4000-a100-000000000001',
        '10000000-0000-4000-b000-000000000001', '10000000-0000-4000-c000-000000000001', 1);
select results_eq('select shampoo, conditioner from stock', $$values (10::numeric, 0::numeric)$$,
  'items without a product leave stock alone');

delete from public."order" where id = '10000000-0000-4000-a100-000000000001';
select is((select conditioner from stock), 6::numeric, 'deleting the order restores stock of its items');

select ok(
  not has_function_privilege('authenticated', 'private.order_item_adjust_product_stock()', 'execute'),
  'API roles cannot call the trigger function directly'
);

select * from finish();
rollback;
