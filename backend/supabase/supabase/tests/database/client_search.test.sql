begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(23);

insert into auth.users (id, email, email_confirmed_at) values
  ('31000000-0000-4000-a000-000000000001', 'owner-a@search.test', now());

insert into public.company (id, name) values
  ('31000000-0000-4000-b000-000000000001', 'Search A'),
  ('31000000-0000-4000-b000-000000000002', 'Search B');
insert into public.location (id, company_id, name, timezone, is_primary, is_active) values
  ('31000000-0000-4000-c000-000000000001', '31000000-0000-4000-b000-000000000001', 'A main', 'Europe/Brussels', true, true),
  ('31000000-0000-4000-c000-000000000003', '31000000-0000-4000-b000-000000000001', 'A second', 'Europe/Brussels', false, true),
  ('31000000-0000-4000-c000-000000000002', '31000000-0000-4000-b000-000000000002', 'B main', 'Europe/Brussels', true, true);
insert into public.company_membership (user_id, company_id, role_id)
select '31000000-0000-4000-a000-000000000001', '31000000-0000-4000-b000-000000000001', r.id
from public.role r
where r.is_system and r.name = 'owner';

insert into public.client (id, company_id, first_name, last_name, email, phone) values
  ('31000000-0000-4000-d000-000000000001', '31000000-0000-4000-b000-000000000001', 'D''Ana', 'Peeters', 'dana.p@search.test', '+32 470 12 34 56'),
  ('31000000-0000-4000-d000-000000000002', '31000000-0000-4000-b000-000000000001', 'Hélène', 'Van den Broeck', 'HELENE@search.test', '0471/22.33.44'),
  ('31000000-0000-4000-d000-000000000003', '31000000-0000-4000-b000-000000000001', 'Danny', 'Smet', null, null),
  ('31000000-0000-4000-d000-000000000004', '31000000-0000-4000-b000-000000000002', 'Dana', 'Peeters', 'dana.other@search.test', '0470123456');
insert into public.client_location (client_id, location_id) values
  ('31000000-0000-4000-d000-000000000001', '31000000-0000-4000-c000-000000000001'),
  ('31000000-0000-4000-d000-000000000002', '31000000-0000-4000-c000-000000000001'),
  ('31000000-0000-4000-d000-000000000003', '31000000-0000-4000-c000-000000000003'),
  ('31000000-0000-4000-d000-000000000004', '31000000-0000-4000-c000-000000000002');

create function pg_temp.found(p_term text, p_company int default 1) returns text[] language sql as $$
  select coalesce(array_agg(s.first_name order by s.first_name), '{}')
  from public.search_company_clients(('31000000-0000-4000-b000-00000000000' || p_company)::uuid, p_term) s
$$;

-- Names, accents, spaces and punctuation.
select is(pg_temp.found('Dana'), array['D''Ana'], 'Dana finds D''Ana');
select is(pg_temp.found('D''Ana'), array['D''Ana'], 'D''Ana finds D''Ana');
select is(pg_temp.found('D’Ana'), array['D''Ana'], 'a curly apostrophe still finds D''Ana');
select is(pg_temp.found('Dana Peeters'), array['D''Ana'], 'first and last name together');
select is(pg_temp.found('peeters dana'), array['D''Ana'], 'last name first');
select is(pg_temp.found('helene'), array['Hélène'], 'no accents finds an accented name');
select is(pg_temp.found('van den'), array['Hélène'], 'several words of a last name');
select is(pg_temp.found('vandenbroeck'), array['Hélène'], 'a last name typed without spaces');
select is(pg_temp.found('dan'), array['D''Ana', 'Danny'], 'a prefix finds every match');
select is(pg_temp.found('nobody here'), '{}'::text[], 'no match returns no rows');
select is(pg_temp.found('Da%y'), '{}'::text[], 'a percent sign is not a wildcard');

-- Email and phone.
select is(pg_temp.found('dana.p@search'), array['D''Ana'], 'part of an email');
select is(pg_temp.found('helene@SEARCH.test'), array['Hélène'], 'email ignores case');
select is(pg_temp.found('0470123456'), array['D''Ana'], 'national phone finds an international number');
select is(pg_temp.found('0470 12 34 56'), array['D''Ana'], 'phone typed with spaces');
select is(pg_temp.found('+32471223344'), array['Hélène'], 'international phone finds a national number');

-- Scope, paging and the edge function wrapper.
select is(
  (select count(*)::int from public.search_company_clients(null, 'Peeters')),
  0,
  'without a salon nothing is returned'
);
select is(
  (select array_agg(s.first_name order by s.first_name)
   from public.search_company_clients('31000000-0000-4000-b000-000000000001', '', '31000000-0000-4000-c000-000000000001') s),
  array['D''Ana', 'Hélène'],
  'a location only lists its own clients'
);
select results_eq(
  $$select s.first_name, s.total_count from public.search_company_clients('31000000-0000-4000-b000-000000000001', '', null, 'first_name', false, 2, 0) s$$,
  $$values ('D''Ana'::text, 3::bigint), ('Danny', 3)$$,
  'a page is sorted and carries the full count'
);
select is(
  (select array_agg(s.first_name) from public.search_clients_by_company('Dana', '31000000-0000-4000-b000-000000000002') s),
  array['Dana'],
  'the edge function search stays in its salon'
);
select is(
  (select count(*)::int from public.search_clients_by_company('Peeters', null)),
  0,
  'the edge function search needs a salon'
);

-- Staff through the API only see their salon even if they pass another one.
set local role authenticated;
set local request.jwt.claims = '{"sub":"31000000-0000-4000-a000-000000000001","role":"authenticated"}';
select is(pg_temp.found('Peeters'), array['D''Ana'], 'staff can search their own salon');
select is(pg_temp.found('Peeters', 2), '{}'::text[], 'staff cannot search another salon');
reset role;

select * from finish();
rollback;
