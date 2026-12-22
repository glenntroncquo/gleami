begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(39);

alter table public.appointment disable trigger appointment_insert_sync_timetree_create;
alter table public.appointment disable trigger appointment_update_sync_timetree_cancel;
alter table public.appointment disable trigger appointment_update_sync_timetree_update;
alter table public.appointment disable trigger appointment_insert_email;
alter table public.appointment disable trigger appointment_update_email;

-- Two salons with one owner each, a customer with a verified login, and one
-- whose email is not verified yet.
insert into auth.users (id, email, email_confirmed_at) values
  ('30000000-0000-4000-a000-000000000001', 'owner-a@client.test', now()),
  ('30000000-0000-4000-a000-000000000002', 'owner-b@client.test', now()),
  ('30000000-0000-4000-a000-000000000003', 'verified@client.test', now()),
  ('30000000-0000-4000-a000-000000000004', 'pending@client.test', null),
  ('30000000-0000-4000-a000-000000000005', 'nobody@client.test', null);

insert into public.company (id, name) values
  ('30000000-0000-4000-b000-000000000001', 'Salon A'),
  ('30000000-0000-4000-b000-000000000002', 'Salon B');
insert into public.location (id, company_id, name, timezone, is_primary, is_active) values
  ('30000000-0000-4000-c000-000000000001', '30000000-0000-4000-b000-000000000001', 'A', 'Europe/Brussels', true, true),
  ('30000000-0000-4000-c000-000000000002', '30000000-0000-4000-b000-000000000002', 'B', 'Europe/Brussels', true, true);
insert into public.company_membership (user_id, company_id, role_id)
select m.user_id, m.company_id, r.id
from (values
  ('30000000-0000-4000-a000-000000000001'::uuid, '30000000-0000-4000-b000-000000000001'::uuid),
  ('30000000-0000-4000-a000-000000000002'::uuid, '30000000-0000-4000-b000-000000000002'::uuid)
) m(user_id, company_id)
cross join public.role r
where r.is_system and r.name = 'owner';

insert into public.staff (id, company_id, email) values
  ('30000000-0000-4000-d000-000000000001', '30000000-0000-4000-b000-000000000001', 'staff-a@client.test'),
  ('30000000-0000-4000-d000-000000000002', '30000000-0000-4000-b000-000000000002', 'staff-b@client.test');
insert into public.service (id, company_id, name, is_active) values
  ('30000000-0000-4000-e000-000000000001', '30000000-0000-4000-b000-000000000001', 'Cut', true),
  ('30000000-0000-4000-e000-000000000002', '30000000-0000-4000-b000-000000000002', 'Cut', true);
insert into public.service_variant (id, company_id, service_id, name, price, client_duration_minutes, staff_duration_minutes, is_active) values
  ('30000000-0000-4000-f000-000000000001', '30000000-0000-4000-b000-000000000001', '30000000-0000-4000-e000-000000000001', 'Cut', 25, 30, 30, true),
  ('30000000-0000-4000-f000-000000000002', '30000000-0000-4000-b000-000000000002', '30000000-0000-4000-e000-000000000002', 'Cut', 25, 30, 30, true);
insert into public.staff_service (company_id, location_id, staff_id, service_id) values
  ('30000000-0000-4000-b000-000000000001', '30000000-0000-4000-c000-000000000001', '30000000-0000-4000-d000-000000000001', '30000000-0000-4000-e000-000000000001'),
  ('30000000-0000-4000-b000-000000000002', '30000000-0000-4000-c000-000000000002', '30000000-0000-4000-d000-000000000002', '30000000-0000-4000-e000-000000000002');
insert into public.location_service (location_id, service_id) values
  ('30000000-0000-4000-c000-000000000001', '30000000-0000-4000-e000-000000000001'),
  ('30000000-0000-4000-c000-000000000002', '30000000-0000-4000-e000-000000000002');
insert into public.staff_schedule_rule (company_id, staff_id, location_id, day_of_week, start_time, end_time)
select s.company_id, s.id, l.id, d, '08:00', '20:00'
from public.staff s
join public.location l on l.company_id = s.company_id
cross join generate_series(0, 6) d
where s.id in ('30000000-0000-4000-d000-000000000001', '30000000-0000-4000-d000-000000000002');

create temp table call_result (name text primary key, result jsonb);
grant all on call_result to authenticated;

-- Public booking as the booking edge function calls it.
create function pg_temp.book(p_salon int, p_start timestamptz, p_email text, p_first_name text, p_referral text default null)
returns jsonb language sql as $$
  select public.create_appointment_with_referral(
    p_company_id := ('30000000-0000-4000-b000-00000000000' || p_salon)::uuid,
    p_staff_id := ('30000000-0000-4000-d000-00000000000' || p_salon)::uuid,
    p_email := p_email,
    p_first_name := p_first_name,
    p_last_name := 'Tester',
    p_phone := '0470 00 00 00',
    p_price := 0,
    p_notes := null,
    p_duration_in_minutes := 30,
    p_start := p_start,
    p_end := p_start + interval '30 minutes',
    p_actual_start := p_start,
    p_actual_end := p_start + interval '30 minutes',
    p_image_path := null,
    p_segments := jsonb_build_array(jsonb_build_object(
      'service_variant_id', '30000000-0000-4000-f000-00000000000' || p_salon,
      'staff_id', '30000000-0000-4000-d000-00000000000' || p_salon)),
    p_referral_code := p_referral,
    p_location_id := ('30000000-0000-4000-c000-00000000000' || p_salon)::uuid
  )
$$;

create function pg_temp.staff_book(p_start timestamptz, p_client_id uuid, p_email text, p_first_name text)
returns jsonb language sql as $$
  select public.create_appointment_staff(
    p_company_id := '30000000-0000-4000-b000-000000000001',
    p_staff_id := '30000000-0000-4000-d000-000000000001',
    p_client_id := p_client_id,
    p_price := 0,
    p_notes := null,
    p_duration_in_minutes := 30,
    p_start := p_start,
    p_end := p_start + interval '30 minutes',
    p_actual_start := p_start,
    p_actual_end := p_start + interval '30 minutes',
    p_image_path := null,
    p_segments := '[{"service_variant_id":"30000000-0000-4000-f000-000000000001","staff_id":"30000000-0000-4000-d000-000000000001"}]',
    p_email := p_email,
    p_first_name := p_first_name,
    p_last_name := null,
    p_phone := null,
    p_location_id := '30000000-0000-4000-c000-000000000001'
  )
$$;

create function pg_temp.result(p_name text) returns jsonb language sql as $$
  select result from call_result where name = p_name
$$;
create function pg_temp.client_of(p_name text) returns uuid language sql as $$
  select (result->>'client_id')::uuid from call_result where name = p_name
$$;

-- Public bookings.
insert into call_result values ('a1', pg_temp.book(1, '2027-01-11 09:00+01', ' Pat@Client.test ', 'Pat'));
insert into call_result values ('a2', pg_temp.book(1, '2027-01-11 10:00+01', 'pat@client.TEST', 'Patricia'));
insert into call_result values ('b1', pg_temp.book(2, '2027-01-11 09:00+01', 'pat@client.test', 'Pat'));
insert into call_result values ('bad_referral', pg_temp.book(1, '2027-01-11 11:00+01', 'new@client.test', 'New', 'NOPE'));
insert into call_result values ('no_email', pg_temp.book(1, '2027-01-11 11:00+01', '  ', 'Nobody'));

select is(pg_temp.result('a1')->>'error', null, 'a public booking succeeds');
select results_eq(
  $$select email, first_name, company_id from public.client where id = pg_temp.client_of('a1')$$,
  $$values ('pat@client.test'::text, 'Pat'::text, '30000000-0000-4000-b000-000000000001'::uuid)$$,
  'it creates a client in that salon with a lowercase email'
);
select is(
  (select booked_contact from public.appointment where id = (pg_temp.result('a1')->>'id')::uuid),
  '{"first_name":"Pat","last_name":"Tester","email":"Pat@Client.test","phone":"0470 00 00 00"}'::jsonb,
  'the visit keeps the contact details as typed'
);
select is(pg_temp.client_of('a2'), pg_temp.client_of('a1'), 'a second booking reuses the salon client, ignoring case');
select is((select first_name from public.client where id = pg_temp.client_of('a1')), 'Pat', 'a booking never edits the client row');
select is(
  (select booked_contact->>'first_name' from public.appointment where id = (pg_temp.result('a2')->>'id')::uuid),
  'Patricia',
  'the new name is kept on the second visit'
);
select isnt(pg_temp.client_of('b1'), pg_temp.client_of('a1'), 'another salon gets its own client row');
select is(
  (select company_id from public.client where id = pg_temp.client_of('b1')),
  '30000000-0000-4000-b000-000000000002'::uuid,
  'that row belongs to the other salon'
);
select is((select count(*)::int from public.client where email = 'pat@client.test'), 2, 'one row per salon');
select throws_ok(
  $$insert into public.client (company_id, email) values ('30000000-0000-4000-b000-000000000001', 'PAT@client.test')$$,
  '23505', null,
  'an email is unique within a salon'
);
select is(pg_temp.result('bad_referral')->>'error', 'REFERRAL_INVALID', 'an unknown referral code is refused');
select is((select count(*)::int from public.client where email = 'new@client.test'), 0, 'a refused booking leaves no client behind');
select is(pg_temp.result('no_email')->>'error', 'EMAIL_REQUIRED', 'a public booking needs an email');

-- Staff bookings.
insert into call_result values ('staff_other_salon', pg_temp.staff_book('2027-01-12 09:00Z', pg_temp.client_of('b1'), null, null));
insert into call_result values ('staff_existing', pg_temp.staff_book('2027-01-12 10:00Z', pg_temp.client_of('a1'), null, 'Changed'));
insert into call_result values ('staff_email', pg_temp.staff_book('2027-01-12 11:00Z', null, 'PAT@client.test', 'Pat'));
insert into call_result values ('staff_walk_in', pg_temp.staff_book('2027-01-12 12:00Z', null, null, null));

select is(pg_temp.result('staff_other_salon')->>'error', 'INVALID_CLIENT', 'staff cannot book a client of another salon');
select is(pg_temp.result('staff_existing')->>'error', null, 'staff can book an existing client');
select is((select first_name from public.client where id = pg_temp.client_of('a1')), 'Pat', 'a staff booking does not edit the client either');
select is(
  (select booked_contact->>'first_name' from public.appointment where id = (pg_temp.result('staff_existing')->>'id')::uuid),
  'Changed',
  'what staff typed is kept on the visit'
);
select is(pg_temp.client_of('staff_email'), pg_temp.client_of('a1'), 'staff booking by email finds the salon client');
select results_eq(
  $$select email, first_name, company_id from public.client where id = pg_temp.client_of('staff_walk_in')$$,
  $$values (null::text, 'Walk-in'::text, '30000000-0000-4000-b000-000000000001'::uuid)$$,
  'a walk-in is created in the salon'
);
select is(
  public.create_appointment(
    p_company_id := '30000000-0000-4000-b000-000000000001',
    p_staff_id := '30000000-0000-4000-d000-000000000001',
    p_client_id := pg_temp.client_of('b1'),
    p_price := 0, p_notes := null, p_duration_in_minutes := 30,
    p_start := '2027-01-11 15:00+01', p_end := '2027-01-11 15:30+01',
    p_actual_start := '2027-01-11 15:00+01', p_actual_end := '2027-01-11 15:30+01',
    p_image_path := null,
    p_segments := '[{"service_variant_id":"30000000-0000-4000-f000-000000000001","staff_id":"30000000-0000-4000-d000-000000000001"}]',
    p_location_id := '30000000-0000-4000-c000-000000000001'
  )->>'error',
  'INVALID_CLIENT',
  'create_appointment refuses a client of another salon'
);
select throws_ok(
  format(
    $$insert into public.appointment (company_id, location_id, staff_id, client_id, price, start, "end")
      values ('30000000-0000-4000-b000-000000000001', '30000000-0000-4000-c000-000000000001',
              '30000000-0000-4000-d000-000000000001', %L, 0, '2027-01-13 09:00', '2027-01-13 09:30')$$,
    pg_temp.client_of('b1')
  ),
  '23514', null,
  'a visit cannot point at a client of another salon'
);
select throws_ok(
  format(
    $$insert into public.client_location (client_id, location_id) values (%L, '30000000-0000-4000-c000-000000000002')$$,
    pg_temp.client_of('a1')
  ),
  '23514', null,
  'a client cannot be linked to a location of another salon'
);

-- Marketplace login.
insert into call_result values ('verified', pg_temp.book(1, '2027-01-11 12:00+01', 'Verified@Client.test', 'Vera'));
insert into call_result values ('pending', pg_temp.book(1, '2027-01-11 13:00+01', 'pending@client.test', 'Penny'));

select is(
  (select user_id from public.client where id = pg_temp.client_of('verified')),
  '30000000-0000-4000-a000-000000000003'::uuid,
  'a new client is linked to the login with the same verified email'
);
select is((select user_id from public.client where id = pg_temp.client_of('pending')), null, 'an unverified email is not linked');

update auth.users set email_confirmed_at = now() where id = '30000000-0000-4000-a000-000000000004';
select results_eq(
  $$select * from public.marketplace_link_customer('30000000-0000-4000-a000-000000000004', 'pending@client.test', 'Penny', 'Tester', null)$$,
  $$values (1, 1)$$,
  'after verification the login is linked to the existing client and visit'
);
select is(
  (select count(*)::int from public.client where email = 'pending@client.test'),
  1,
  'linking does not create a client without a salon'
);
select throws_ok(
  $$select * from public.marketplace_link_customer('30000000-0000-4000-a000-000000000005', 'nobody@client.test', null, null, null)$$,
  'P0001', null,
  'a login without a verified email is not linked'
);

-- Salon staff through the API.
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-4000-a000-000000000001","role":"authenticated"}';

select is((select count(*)::int from public.client where email = 'pat@client.test'), 1, 'an owner only sees the clients of their salon');
select is((select count(*)::int from public.search_company_clients('30000000-0000-4000-b000-000000000002', 'Pat')), 0, 'search does not reach clients of another salon');
update public.client set first_name = 'Hacked' where id = pg_temp.client_of('b1');
select throws_ok(
  $$insert into public.client (first_name) values ('No salon')$$,
  '42501', null,
  'staff cannot add a client without a salon'
);
select lives_ok(
  $$insert into public.client (company_id, first_name) values ('30000000-0000-4000-b000-000000000001', 'With salon')$$,
  'staff can add a client to their own salon'
);
select throws_ok(
  $$insert into public.client (company_id, first_name) values ('30000000-0000-4000-b000-000000000002', 'Intruder')$$,
  '42501', null,
  'an owner cannot add a client to another salon'
);
select throws_ok(
  format($$update public.client set company_id = '30000000-0000-4000-b000-000000000002' where id = %L$$, pg_temp.client_of('a1')),
  '42501', null,
  'a client cannot move to another salon'
);
update public.client set email = 'other@client.test' where id = pg_temp.client_of('verified');
insert into call_result values ('after_change', (select jsonb_build_object('user_id', c.user_id) from public.client c where c.id = pg_temp.client_of('verified')));
update public.client set email = 'VERIFIED@client.test' where id = pg_temp.client_of('verified');
insert into call_result values ('after_restore', (select jsonb_build_object('user_id', c.user_id) from public.client c where c.id = pg_temp.client_of('verified')));
insert into call_result values ('edit_other_client', public.staff_update_appointment(
  (pg_temp.result('a1')->>'id')::uuid, '2027-01-11 09:00',
  '[{"service_variant_id":"30000000-0000-4000-f000-000000000001","staff_id":"30000000-0000-4000-d000-000000000001"}]',
  pg_temp.client_of('b1')));
reset role;

select is((select first_name from public.client where id = pg_temp.client_of('b1')), 'Pat', 'an owner cannot edit a client of another salon');
select throws_ok(
  $$insert into public.client (first_name) values ('No salon')$$,
  '23502', null,
  'a client always has a salon'
);
select is(pg_temp.result('after_change'), '{"user_id": null}'::jsonb, 'changing the email unlinks the login');
select is(pg_temp.result('after_restore'), '{"user_id": "30000000-0000-4000-a000-000000000003"}'::jsonb, 'changing it back links it again');
select is(pg_temp.result('edit_other_client')->>'error', 'INVALID_CLIENT', 'a staff edit cannot move a visit to a client of another salon');
select results_eq(
  $$select id from public.search_clients_by_company('Pat', '30000000-0000-4000-b000-000000000002')$$,
  $$select pg_temp.client_of('b1')$$,
  'search by salon only returns that salon''s clients'
);

select * from finish();
rollback;
