begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(17);

insert into public.company (id, name) values
  ('44000000-0000-4000-b000-000000000001', 'Staff price');
insert into public.location (id, company_id, name, timezone, is_primary, is_active) values
  ('44000000-0000-4000-c000-000000000001', '44000000-0000-4000-b000-000000000001', 'A', 'Europe/Brussels', true, true);
insert into public.service (id, company_id, name) values
  ('44000000-0000-4000-e000-000000000001', '44000000-0000-4000-b000-000000000001', 'Color');
insert into public.service_variant (id, company_id, service_id, name, price, client_duration_minutes) values
  ('44000000-0000-4000-e100-000000000001', '44000000-0000-4000-b000-000000000001', '44000000-0000-4000-e000-000000000001', 'Long', 100, 60);
insert into public.product (id, company_id, name, stock_qty, price_gross, created_at) values
  ('44000000-0000-4000-f000-000000000001', '44000000-0000-4000-b000-000000000001', 'Shampoo', 4, 30, now());

insert into public."order" (id, company_id, location_id, total_amount, payment_status, date)
select ('44000000-0000-4000-aa00-00000000000' || n)::uuid, '44000000-0000-4000-b000-000000000001',
       '44000000-0000-4000-c000-000000000001', total, 'unpaid', now()
from (values (1, 80), (2, 120), (3, 80), (4, 155)) as o(n, total);

insert into public.order_item (id, order_id, company_id, location_id, service_variant_id, product_id, quantity, unit_price, discount_amount)
select ('44000000-0000-4000-ab00-00000000000' || n)::uuid, ('44000000-0000-4000-aa00-00000000000' || o)::uuid,
       '44000000-0000-4000-b000-000000000001', '44000000-0000-4000-c000-000000000001',
       case when kind = 's' then '44000000-0000-4000-e100-000000000001'::uuid end,
       case when kind = 'p' then '44000000-0000-4000-f000-000000000001'::uuid end,
       1, price, discount
from (values
  (1, 1, 's', 80, 0), (2, 2, 's', 120, 0), (3, 3, 's', 90, 10),
  (4, 4, 's', null, 0), (5, 4, 'p', 25, 0), (6, 4, 'p', null, 0)
) as i(n, o, kind, price, discount);

create function pg_temp.line(n int) returns public.order_item language sql as
$$ select * from public.order_item where id = ('44000000-0000-4000-ab00-00000000000' || n)::uuid $$;
create function pg_temp.status(n int) returns text language sql as
$$ select payment_status from public."order" where id = ('44000000-0000-4000-aa00-00000000000' || n)::uuid $$;
create function pg_temp.pay(n int, amount numeric) returns void language sql as $$
  insert into public.payment (order_id, company_id, location_id, payment_method, amount, amount_gross, status, payment_status)
  values (('44000000-0000-4000-aa00-00000000000' || n)::uuid, '44000000-0000-4000-b000-000000000001',
          '44000000-0000-4000-c000-000000000001', 'cash', amount, amount, 'succeeded', 'paid')
$$;

select is((pg_temp.line(1)).unit_price::numeric, 80::numeric, 'a lower service price is kept');
select is((pg_temp.line(2)).total::numeric, 120::numeric, 'a higher service price is kept');
select is((pg_temp.line(3)).total::numeric, 80::numeric, 'the discount applies to the staff price');
select is((pg_temp.line(4)).unit_price::numeric, 100::numeric, 'a service line without a price gets the catalog price');
select is((pg_temp.line(5)).unit_price::numeric, 25::numeric, 'a product price is kept');
select is((pg_temp.line(6)).unit_price::numeric, 30::numeric, 'a product line without a price gets the catalog price');

update public.order_item set unit_price = 70 where id = '44000000-0000-4000-ab00-000000000004';
select is((pg_temp.line(4)).total::numeric, 70::numeric, 'a price edited later is kept');
update public.order_item set quantity = 2 where id = '44000000-0000-4000-ab00-000000000004';
select is((pg_temp.line(4)).total::numeric, 140::numeric, 'changing the quantity keeps the staff price');

select pg_temp.pay(1, 80);
select is(pg_temp.status(1), 'paid', 'price 80 with 80 paid is paid');
select pg_temp.pay(2, 120);
select is((select amount_paid from public."order" where id = '44000000-0000-4000-aa00-000000000002')::numeric,
  120::numeric, 'a higher price records the full payment');
select pg_temp.pay(3, 50);
select is(pg_temp.status(3), 'partially_paid', 'price 80 with 50 paid is still partially paid');
select is((select unit_price from public.order_item where order_id = '44000000-0000-4000-aa00-000000000001')::numeric,
  80::numeric, 'finalizing the receipt keeps the staff price');

-- Returns: order 3 has price 90 with 10 discount, order 1 has price 80.
select pg_temp.pay(3, 30);
set local request.jwt.claims = '{"role":"service_role"}';
select lives_ok($$ select public.create_return_order('44000000-0000-4000-aa00-000000000001') $$,
  'a receipt with a staff price can be returned');
select lives_ok($$ select public.create_return_order('44000000-0000-4000-aa00-000000000003', false) $$,
  'a discounted receipt can be returned without restocking');
create function pg_temp.returned(n int) returns public.order_item language sql as $$
  select i.* from public.order_item i join public."order" o on o.id = i.order_id
  where o.return_of_order_id = ('44000000-0000-4000-aa00-00000000000' || n)::uuid $$;
select is((pg_temp.returned(1)).total::numeric, -80::numeric, 'the return uses the staff price');
select is((pg_temp.returned(3)).total::numeric, -80::numeric, 'the return line mirrors the discounted total');
select is((pg_temp.returned(3)).discount_amount::numeric, 10::numeric, 'the return line keeps a positive discount');

select * from finish();
rollback;
