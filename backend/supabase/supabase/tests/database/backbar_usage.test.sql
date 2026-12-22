begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(13);

alter table public.appointment disable trigger appointment_insert_sync_timetree_create;
alter table public.appointment disable trigger appointment_insert_email;

insert into auth.users (id, email, email_confirmed_at) values
  ('33000000-0000-4000-a000-000000000001', 'stylist@backbar.test', now()),
  ('33000000-0000-4000-a000-000000000002', 'nobody@backbar.test', now());
insert into public.company (id, name) values
  ('33000000-0000-4000-b000-000000000001', 'Backbar A'),
  ('33000000-0000-4000-b000-000000000002', 'Backbar B');
insert into public.location (id, company_id, name, timezone, is_primary, is_active) values
  ('33000000-0000-4000-c000-000000000001', '33000000-0000-4000-b000-000000000001', 'A', 'Europe/Brussels', true, true);
insert into public.role (id, scope, name, company_id, is_system) values
  ('33000000-0000-4000-9000-000000000001', 'company', 'fiche only', '33000000-0000-4000-b000-000000000001', false),
  ('33000000-0000-4000-9000-000000000002', 'company', 'nothing', '33000000-0000-4000-b000-000000000001', false);
insert into public.role_permission (role_id, permission_key) values
  ('33000000-0000-4000-9000-000000000001', 'clients:manage');
insert into public.company_membership (user_id, company_id, role_id) values
  ('33000000-0000-4000-a000-000000000001', '33000000-0000-4000-b000-000000000001', '33000000-0000-4000-9000-000000000001'),
  ('33000000-0000-4000-a000-000000000002', '33000000-0000-4000-b000-000000000001', '33000000-0000-4000-9000-000000000002');
insert into public.staff (id, company_id, email) values
  ('33000000-0000-4000-d000-000000000001', '33000000-0000-4000-b000-000000000001', 'staff@backbar.test');
insert into public.client (id, company_id, first_name, last_name, email) values
  ('33000000-0000-4000-e000-000000000001', '33000000-0000-4000-b000-000000000001', 'Ada', 'Bar', 'ada@backbar.test');
insert into public.product (id, company_id, name, stock_qty, price_gross, created_at) values
  ('33000000-0000-4000-f000-000000000001', '33000000-0000-4000-b000-000000000001', 'Color', 4, 10, now()),
  ('33000000-0000-4000-f000-000000000002', '33000000-0000-4000-b000-000000000002', 'Not ours', 4, 10, now());
insert into public.appointment (id, staff_id, client_id, company_id, location_id, price, start, "end", created_at) values
  ('33000000-0000-4000-aa00-000000000001', '33000000-0000-4000-d000-000000000001', '33000000-0000-4000-e000-000000000001',
   '33000000-0000-4000-b000-000000000001', '33000000-0000-4000-c000-000000000001', 40, '2026-12-22 10:00', '2026-12-22 11:00', now());

create temp table ids as
  select
    (select id from public.product_variant where product_id = '33000000-0000-4000-f000-000000000001') as ours,
    (select id from public.product_variant where product_id = '33000000-0000-4000-f000-000000000002') as theirs,
    null::uuid as usage;
grant select, update on ids to authenticated;
create temp table before_open as
  select coalesce((select on_hand from public.inventory_level where variant_id = (select ours from ids)), 0) as on_hand;
grant select on before_open to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"33000000-0000-4000-a000-000000000001","role":"authenticated"}';

select lives_ok($$
  update ids set usage = (public.record_backbar_usage(
    '33000000-0000-4000-c000-000000000001', ours, 1, null, '33000000-0000-4000-aa00-000000000001')).id
$$, 'someone who can only fill in fiches can open a bottle');
select is(
  (select on_hand from public.inventory_level where variant_id = (select ours from ids)),
  (select on_hand - 1 from before_open), 'one bottle leaves the stock');
select is(
  (select appointment_id from public.backbar_usage where id = (select usage from ids)),
  '33000000-0000-4000-aa00-000000000001'::uuid, 'it is linked to the visit');
select is(
  (select staff_id from public.backbar_usage where id = (select usage from ids)),
  '33000000-0000-4000-d000-000000000001'::uuid, 'it is linked to the stylist of the visit');
select throws_ok($$
  select public.record_backbar_usage('33000000-0000-4000-c000-000000000001', (select theirs from ids), 1)
$$, 'P0002', 'product not found', 'another salon''s product is refused');
select throws_ok($$
  select public.record_backbar_usage('33000000-0000-4000-c000-000000000001', (select ours from ids), 1, null, gen_random_uuid())
$$, 'P0002', 'appointment not found', 'an unknown visit is refused');

set local request.jwt.claims = '{"sub":"33000000-0000-4000-a000-000000000002","role":"authenticated"}';
select throws_ok($$
  select public.record_backbar_usage('33000000-0000-4000-c000-000000000001', (select ours from ids), 1)
$$, '42501', 'not allowed', 'a member without permission cannot open a bottle');
select throws_ok($$ select public.undo_backbar_usage((select usage from ids)) $$,
  '42501', 'not allowed', 'nor undo one');

set local request.jwt.claims = '{"sub":"33000000-0000-4000-a000-000000000001","role":"authenticated"}';
select lives_ok($$ select public.undo_backbar_usage((select usage from ids)) $$, 'opening can be undone');
select lives_ok($$ select public.undo_backbar_usage((select usage from ids)) $$, 'undoing twice is harmless');
select is(
  (select on_hand from public.inventory_level where variant_id = (select ours from ids)),
  (select on_hand from before_open), 'the bottle is back once');
select is_empty($$ select 1 from public.backbar_usage where id = (select usage from ids) $$,
  'the usage no longer counts in reports');

set local role anon;
select throws_ok($$ select public.undo_backbar_usage(gen_random_uuid()) $$,
  '42501', null, 'anonymous visitors cannot call it');

select * from finish();
rollback;
