begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(8);

insert into auth.users (id, email) values
  ('40000000-0000-4000-a000-000000000001', 'owner@scan.test');
insert into public.company (id, name) values ('40000000-0000-4000-b000-000000000001', 'Scan Salon');
insert into public.location (id, company_id, name, is_primary) values
  ('40000000-0000-4000-c000-000000000001', '40000000-0000-4000-b000-000000000001', 'Primary', true),
  ('40000000-0000-4000-c000-000000000002', '40000000-0000-4000-b000-000000000001', 'Second', false);
insert into public.company_membership (user_id, company_id, role_id)
select '40000000-0000-4000-a000-000000000001', '40000000-0000-4000-b000-000000000001', r.id
from public.role r where r.is_system and r.name = 'owner';
insert into public.product (id, company_id, name, barcode, stock_qty, cost_price, price_gross, created_at)
values (
  '40000000-0000-4000-f000-000000000001',
  '40000000-0000-4000-b000-000000000001',
  'Scan Oil',
  '4006381333931',
  4,
  2,
  9,
  now()
);
insert into public.product (id, company_id, name, stock_qty, cost_price, price_gross, created_at)
values (
  '40000000-0000-4000-f000-000000000002',
  '40000000-0000-4000-b000-000000000001',
  'Scan Wax',
  3,
  2,
  8,
  now()
);

select hasnt_table('public', 'stocktake', 'stocktake session table is gone');
select hasnt_table('public', 'stocktake_line', 'stocktake line table is gone');
select has_function('public', 'apply_stock_count', 'count corrections are applied through one RPC');

insert into public.product_barcode (company_id, variant_id, code_raw, kind, is_primary)
select
  '40000000-0000-4000-b000-000000000001',
  v.id,
  '9780201379624',
  'gtin',
  false
from public.product_variant v
where v.product_id = '40000000-0000-4000-f000-000000000001';

select is(
  (select gtin14 from public.product_barcode where code_raw = '9780201379624'),
  '09780201379624',
  'an attached barcode is stored as GTIN-14'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"40000000-0000-4000-a000-000000000001","role":"authenticated"}';

select public.apply_stock_count(
  '40000000-0000-4000-c000-000000000001',
  'actual',
  jsonb_build_array(jsonb_build_object(
    'variant_id', (select id from public.product_variant where product_id = '40000000-0000-4000-f000-000000000001'),
    'counted', 7
  )),
  false,
  null,
  'count-actual-1'
);

select is(
  (select on_hand from public.inventory_level il
    join public.product_variant v on v.id = il.variant_id
   where v.product_id = '40000000-0000-4000-f000-000000000001'
     and il.location_id = '40000000-0000-4000-c000-000000000001'),
  7::numeric,
  'an actual count writes the difference against live stock'
);

select public.apply_stock_count(
  '40000000-0000-4000-c000-000000000001',
  'actual',
  '[]'::jsonb,
  true,
  null,
  'count-zero-unscanned'
);

select is(
  (select on_hand from public.inventory_level il
    join public.product_variant v on v.id = il.variant_id
   where v.product_id = '40000000-0000-4000-f000-000000000002'
     and il.location_id = '40000000-0000-4000-c000-000000000001'),
  0::numeric,
  'counting unscanned products as zero clears their live stock'
);

select public.record_opening_balance(
  (select id from public.product_variant where product_id = '40000000-0000-4000-f000-000000000001'),
  '40000000-0000-4000-c000-000000000002',
  6,
  2
);
select is(
  (select on_hand from public.inventory_level il
    join public.product_variant v on v.id = il.variant_id
   where v.product_id = '40000000-0000-4000-f000-000000000001'
     and il.location_id = '40000000-0000-4000-c000-000000000002'),
  6::numeric,
  'opening stock can be recorded at the active location'
);

select public.apply_stock_count(
  '40000000-0000-4000-c000-000000000002',
  'new',
  jsonb_build_array(jsonb_build_object(
    'variant_id', (select id from public.product_variant where product_id = '40000000-0000-4000-f000-000000000001'),
    'counted', 2,
    'unit_cost', 2
  )),
  false,
  null,
  'count-new-1'
);

select is(
  (select on_hand from public.inventory_level il
    join public.product_variant v on v.id = il.variant_id
   where v.product_id = '40000000-0000-4000-f000-000000000001'
     and il.location_id = '40000000-0000-4000-c000-000000000002'),
  8::numeric,
  'a new-stock scan adds the counted quantity'
);

select * from finish();
rollback;
