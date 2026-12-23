begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(21);

alter table public.appointment disable trigger appointment_insert_sync_timetree_create;
alter table public.appointment disable trigger appointment_update_sync_timetree_cancel;
alter table public.appointment disable trigger appointment_update_sync_timetree_update;
alter table public.appointment disable trigger appointment_insert_email;
alter table public.appointment disable trigger appointment_update_email;

insert into auth.users (id, email, email_confirmed_at) values
  ('32000000-0000-4000-a000-000000000001', 'owner-a@fiche.test', now()),
  ('32000000-0000-4000-a000-000000000002', 'owner-b@fiche.test', now());

insert into public.company (id, name) values
  ('32000000-0000-4000-b000-000000000001', 'Fiche Salon A'),
  ('32000000-0000-4000-b000-000000000002', 'Fiche Salon B');
insert into public.location (id, company_id, name, timezone, is_primary, is_active) values
  ('32000000-0000-4000-c000-000000000001', '32000000-0000-4000-b000-000000000001', 'A', 'Europe/Brussels', true, true),
  ('32000000-0000-4000-c000-000000000002', '32000000-0000-4000-b000-000000000002', 'B', 'Europe/Brussels', true, true);
insert into public.company_membership (user_id, company_id, role_id)
select m.user_id, m.company_id, r.id
from (values
  ('32000000-0000-4000-a000-000000000001'::uuid, '32000000-0000-4000-b000-000000000001'::uuid),
  ('32000000-0000-4000-a000-000000000002'::uuid, '32000000-0000-4000-b000-000000000002'::uuid)
) m(user_id, company_id)
cross join public.role r
where r.is_system and r.name = 'owner';

insert into public.staff (id, company_id, email) values
  ('32000000-0000-4000-d000-000000000001', '32000000-0000-4000-b000-000000000001', 'staff-a@fiche.test'),
  ('32000000-0000-4000-d000-000000000002', '32000000-0000-4000-b000-000000000002', 'staff-b@fiche.test');
insert into public.client (id, company_id, first_name, last_name, email) values
  ('32000000-0000-4000-e000-000000000001', '32000000-0000-4000-b000-000000000001', 'Ada', 'Fiche', 'ada@fiche.test'),
  ('32000000-0000-4000-e000-000000000002', '32000000-0000-4000-b000-000000000002', 'Bea', 'Other', 'bea@fiche.test');
insert into public.client_location (client_id, location_id) values
  ('32000000-0000-4000-e000-000000000001', '32000000-0000-4000-c000-000000000001'),
  ('32000000-0000-4000-e000-000000000002', '32000000-0000-4000-c000-000000000002');
insert into public.product (id, company_id, name, stock_qty, cost_price, price_gross, created_at) values
  ('32000000-0000-4000-f000-000000000001', '32000000-0000-4000-b000-000000000001', 'Color 7/1', 4, 3, 10, now()),
  ('32000000-0000-4000-f000-000000000002', '32000000-0000-4000-b000-000000000002', 'Other color', 2, 3, 10, now());

insert into public.appointment (
  id, staff_id, client_id, company_id, location_id, price, start, "end", created_at
) values
  (
    '32000000-0000-4000-aa00-000000000001',
    '32000000-0000-4000-d000-000000000001',
    '32000000-0000-4000-e000-000000000001',
    '32000000-0000-4000-b000-000000000001',
    '32000000-0000-4000-c000-000000000001',
    40,
    '2026-12-22 10:00',
    '2026-12-22 11:00',
    now()
  ),
  (
    '32000000-0000-4000-aa00-000000000002',
    '32000000-0000-4000-d000-000000000002',
    '32000000-0000-4000-e000-000000000002',
    '32000000-0000-4000-b000-000000000002',
    '32000000-0000-4000-c000-000000000002',
    40,
    '2026-12-22 10:00',
    '2026-12-22 11:00',
    now()
  );

select has_table('public', 'client_treatment_fiche', 'fiche header table exists');
select has_table('public', 'client_treatment_fiche_line', 'fiche line table exists');
select has_function('public', 'save_client_treatment_fiche', 'staff can save a fiche in one call');

set local role authenticated;
set local request.jwt.claims = '{"sub":"32000000-0000-4000-a000-000000000001","role":"authenticated"}';

select lives_ok(
  $$
    select public.save_client_treatment_fiche(
      '32000000-0000-4000-aa00-000000000001',
      'Same as last time',
      jsonb_build_array(
        jsonb_build_object(
          'product_id', '32000000-0000-4000-f000-000000000001',
          'specification', '7/1 + 6%',
          'quantity', 40,
          'unit', 'g'
        ),
        jsonb_build_object(
          'product_name', 'Typed toner',
          'specification', 'pearl',
          'quantity', 10,
          'unit', 'ml'
        )
      )
    )
  $$,
  'owner can save a fiche with a catalog product and a typed fallback'
);

select is(
  (select notes from public.client_treatment_fiche
    where appointment_id = '32000000-0000-4000-aa00-000000000001'),
  'Same as last time',
  'the visit notes are stored'
);
select is(
  (select count(*)::int from public.client_treatment_fiche_line l
    join public.client_treatment_fiche f on f.id = l.fiche_id
   where f.appointment_id = '32000000-0000-4000-aa00-000000000001'),
  2,
  'both product lines are stored'
);
select is(
  (select product_name from public.client_treatment_fiche_line
    where product_id = '32000000-0000-4000-f000-000000000001'),
  'Color 7/1',
  'a catalog line snapshots the product name'
);
select is(
  (select il.on_hand from public.inventory_level il
    join public.product_variant v on v.id = il.variant_id
   where v.product_id = '32000000-0000-4000-f000-000000000001'),
  4::numeric,
  'saving a fiche does not change stock'
);

select lives_ok(
  $$
    select public.save_client_treatment_fiche(
      '32000000-0000-4000-aa00-000000000001',
      'Updated formula',
      jsonb_build_array(
        jsonb_build_object(
          'product_name', 'Typed toner',
          'specification', 'pearl',
          'quantity', 12,
          'unit', 'ml'
        )
      )
    )
  $$,
  'saving again replaces the previous lines'
);
select is(
  (select count(*)::int from public.client_treatment_fiche_line l
    join public.client_treatment_fiche f on f.id = l.fiche_id
   where f.appointment_id = '32000000-0000-4000-aa00-000000000001'),
  1,
  'the replaced fiche keeps only the new lines'
);

select throws_ok(
  $$
    select public.save_client_treatment_fiche(
      '32000000-0000-4000-aa00-000000000002',
      'Nope',
      '[]'::jsonb
    )
  $$,
  '42501',
  'not allowed',
  'staff cannot save a fiche for another salon'
);

select throws_ok(
  $$
    select public.save_client_treatment_fiche(
      '32000000-0000-4000-aa00-000000000001',
      null,
      jsonb_build_array(
        jsonb_build_object('product_id', '32000000-0000-4000-f000-000000000002')
      )
    )
  $$,
  '23514',
  'product must belong to the same salon',
  'a line cannot point at another salon product'
);

reset role;

select is(
  (select count(*)::int from public.client_treatment_fiche
    where company_id = '32000000-0000-4000-b000-000000000002'),
  0,
  'the other salon still has no fiche'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"32000000-0000-4000-a000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::int from public.client_treatment_fiche),
  0,
  'salon B cannot read salon A fiches'
);
reset role;

select throws_ok(
  $$
    insert into public.client_treatment_fiche (company_id, client_id, appointment_id)
    values (
      '32000000-0000-4000-b000-000000000001',
      '32000000-0000-4000-e000-000000000002',
      '32000000-0000-4000-aa00-000000000001'
    )
  $$,
  '23514',
  'fiche client must match the visit',
  'the fiche client must be the visit client'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"32000000-0000-4000-a000-000000000001","role":"authenticated"}';
select lives_ok(
  $$
    select public.save_client_fiche_without_visit(
      '32000000-0000-4000-ab00-000000000001',
      '32000000-0000-4000-e000-000000000001',
      'Card from the previous salon',
      jsonb_build_array(jsonb_build_object('product_name', 'Toner', 'quantity', 10, 'unit', 'ml'))
    )
  $$,
  'a fiche can be saved without a visit'
);
select public.save_client_fiche_without_visit(
  '32000000-0000-4000-ab00-000000000001',
  '32000000-0000-4000-e000-000000000001',
  'Corrected card',
  jsonb_build_array(jsonb_build_object('product_name', 'Toner', 'quantity', 15, 'unit', 'ml'))
);
select is(
  (select array_agg(f.notes || ' ' || l.quantity) from public.client_treatment_fiche f
    join public.client_treatment_fiche_line l on l.fiche_id = f.id
   where f.client_id = '32000000-0000-4000-e000-000000000001' and f.appointment_id is null),
  array['Corrected card 15'],
  'saving again updates the same fiche'
);
select lives_ok(
  $$
    select public.save_client_fiche_without_visit(
      '32000000-0000-4000-ab00-000000000002', '32000000-0000-4000-e000-000000000001', 'Second one'
    )
  $$,
  'a client can have several fiches without a visit'
);
select throws_ok(
  $$
    select public.save_client_fiche_without_visit(
      '32000000-0000-4000-ab00-000000000003', '32000000-0000-4000-e000-000000000002', 'Nope'
    )
  $$,
  '42501', 'not allowed',
  'staff cannot write a fiche for a client of another salon'
);
select throws_ok(
  $$
    select public.save_client_fiche_without_visit(
      (select id from public.client_treatment_fiche
        where appointment_id = '32000000-0000-4000-aa00-000000000001'),
      '32000000-0000-4000-e000-000000000001', 'Overwrite'
    )
  $$,
  '42501', 'not allowed',
  'the fiche of a visit cannot be overwritten this way'
);
set local request.jwt.claims = '{"sub":"32000000-0000-4000-a000-000000000002","role":"authenticated"}';
select throws_ok(
  $$
    select public.save_client_fiche_without_visit(
      '32000000-0000-4000-ab00-000000000001', '32000000-0000-4000-e000-000000000002', 'Taken over'
    )
  $$,
  '42501', 'not allowed',
  'another salon cannot take over a fiche by its id'
);
reset role;

select * from finish();
rollback;
