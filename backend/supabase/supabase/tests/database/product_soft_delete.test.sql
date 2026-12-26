begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(13);

insert into auth.users (id, email) values
  ('51000000-0000-4000-a000-000000000001', 'owner@softdelete.test'),
  ('51000000-0000-4000-a000-000000000002', 'outsider@softdelete.test');
insert into public.company (id, name) values ('51000000-0000-4000-b000-000000000001', 'Soft Delete Salon');
insert into public.location (id, company_id, name, is_primary) values
  ('51000000-0000-4000-c000-000000000001', '51000000-0000-4000-b000-000000000001', 'Primary', true);
insert into public.company_membership (user_id, company_id, role_id)
select '51000000-0000-4000-a000-000000000001', '51000000-0000-4000-b000-000000000001', r.id
from public.role r where r.is_system and r.name = 'owner';
insert into public.product_line (id, company_id, name, is_active) values
  ('51000000-0000-4000-e000-000000000001', '51000000-0000-4000-b000-000000000001', 'Brazil', true);
insert into public.product (id, company_id, name, sku, barcode, stock_qty, cost_price, price_gross, product_line_id, created_at)
values
  ('51000000-0000-4000-f000-000000000001', '51000000-0000-4000-b000-000000000001', 'Used Oil', 'OIL-1', '5410000000016', 4, 2, 9, null, now()),
  ('51000000-0000-4000-f000-000000000002', '51000000-0000-4000-b000-000000000001', 'Kept Oil', 'OIL-2', null, 3, 2, 9, '51000000-0000-4000-e000-000000000001', now());

set local role authenticated;
set local request.jwt.claims = '{"sub":"51000000-0000-4000-a000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.delete_product('51000000-0000-4000-f000-000000000001')$$,
  'P0002', null, 'someone outside the salon cannot delete a product'
);

set local request.jwt.claims = '{"sub":"51000000-0000-4000-a000-000000000001","role":"authenticated"}';
select isnt(
  (public.find_variant_by_code('51000000-0000-4000-b000-000000000001', '5410000000016')).id,
  null, 'the barcode finds the product before the delete'
);
select lives_ok(
  $$select public.delete_product('51000000-0000-4000-f000-000000000001')$$,
  'a product with stock history can be deleted'
);
select results_eq(
  $$select is_deleted, active, name from public.product where id = '51000000-0000-4000-f000-000000000001'$$,
  $$values (true, false, 'Used Oil'::text)$$, 'the row stays with its name, hidden and inactive'
);
select is(
  (select is_deleted from public.product_variant where product_id = '51000000-0000-4000-f000-000000000001'),
  true, 'its variant is hidden too'
);
select is(
  (select count(*) from public.inventory_movement m join public.product_variant v on v.id = m.variant_id
   where v.product_id = '51000000-0000-4000-f000-000000000001'),
  1::bigint, 'stock history stays'
);
select is(
  (public.find_variant_by_code('51000000-0000-4000-b000-000000000001', '5410000000016')).id,
  null, 'the barcode no longer finds it'
);
select is(
  (public.find_variant_by_code('51000000-0000-4000-b000-000000000001', 'OIL-1')).id,
  null, 'the sku no longer finds it'
);
select is(
  (select count(*) from public.inventory_valuation where company_id = '51000000-0000-4000-b000-000000000001'),
  1::bigint, 'only the kept product counts in the stock value'
);

insert into public.product (id, company_id, name, barcode, price_gross, created_at) values
  ('51000000-0000-4000-f000-000000000003', '51000000-0000-4000-b000-000000000001', 'New Oil', '5410000000016', 9, now());
select is(
  (public.find_variant_by_code('51000000-0000-4000-b000-000000000001', '5410000000016')).product_id,
  '51000000-0000-4000-f000-000000000003'::uuid, 'a new product can take over the barcode'
);

select is(
  public.apply_stock_count('51000000-0000-4000-c000-000000000001', 'actual', '[]'::jsonb, true),
  1, 'counting the rest as zero leaves the deleted product alone'
);

select lives_ok(
  $$delete from public.product_line where id = '51000000-0000-4000-e000-000000000001'$$,
  'a line in use can be deleted'
);
select results_eq(
  $$select product_line_id, is_deleted from public.product where id = '51000000-0000-4000-f000-000000000002'$$,
  $$values (null::uuid, false)$$, 'its products stay, without a line'
);

select * from finish();
rollback;
