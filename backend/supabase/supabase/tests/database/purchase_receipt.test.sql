begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(7);

insert into auth.users (id, email) values
  ('50000000-0000-4000-a000-000000000001', 'owner@receipt.test');
insert into public.company (id, name) values ('50000000-0000-4000-b000-000000000001', 'Receipt Salon');
insert into public.location (id, company_id, name, is_primary) values
  ('50000000-0000-4000-c000-000000000001', '50000000-0000-4000-b000-000000000001', 'Primary', true);
insert into public.company_membership (user_id, company_id, role_id)
select '50000000-0000-4000-a000-000000000001', '50000000-0000-4000-b000-000000000001', r.id
from public.role r where r.is_system and r.name = 'owner';
insert into public.product (id, company_id, name, stock_qty, cost_price, price_gross, created_at)
values (
  '50000000-0000-4000-f000-000000000001',
  '50000000-0000-4000-b000-000000000001',
  'Receipt Oil',
  4,
  2,
  9,
  now()
);
insert into public.supplier (id, company_id, name)
values (
  '50000000-0000-4000-d000-000000000001',
  '50000000-0000-4000-b000-000000000001',
  'Receipt Supply'
);

select hasnt_column('public', 'purchase_order', 'status', 'purchase receipts have no draft or sent status');
select hasnt_column('public', 'purchase_order', 'expected_at', 'purchase receipts have no expected delivery date');
select hasnt_column('public', 'purchase_order_line', 'quantity_ordered', 'receipt lines keep one quantity');
select hasnt_column('public', 'inventory_level', 'incoming', 'incoming stock from open orders is gone');
select has_function('public', 'record_purchase_receipt', 'saving a purchase writes the receipt');

set local role authenticated;
set local request.jwt.claims = '{"sub":"50000000-0000-4000-a000-000000000001","role":"authenticated"}';

select public.record_purchase_receipt(
  '50000000-0000-4000-c000-000000000001',
  '50000000-0000-4000-d000-000000000001',
  jsonb_build_array(jsonb_build_object(
    'variant_id', (select id from public.product_variant where product_id = '50000000-0000-4000-f000-000000000001'),
    'quantity', 3,
    'unit_cost', 2
  ))
);

select is(
  (select quantity from public.purchase_order_line pol
    join public.product_variant v on v.id = pol.variant_id
   where v.product_id = '50000000-0000-4000-f000-000000000001'),
  3::numeric,
  'the receipt stores the counted quantity'
);

select is(
  (select on_hand from public.inventory_level il
    join public.product_variant v on v.id = il.variant_id
   where v.product_id = '50000000-0000-4000-f000-000000000001'
     and il.location_id = '50000000-0000-4000-c000-000000000001'),
  7::numeric,
  'saving a purchase raises location stock immediately'
);

select * from finish();
rollback;
