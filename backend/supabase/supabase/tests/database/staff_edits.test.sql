begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(39);

-- Appointment and order item webhooks call external services; the
-- transaction is rolled back, but keep them quiet anyway.
alter table public.appointment disable trigger appointment_insert_sync_timetree_create;
alter table public.appointment disable trigger appointment_update_sync_timetree_cancel;
alter table public.appointment disable trigger appointment_update_sync_timetree_update;
alter table public.appointment disable trigger appointment_insert_email;
alter table public.appointment disable trigger appointment_update_email;
alter table public.order_item disable trigger "order-item-handler";

insert into auth.users (id, email) values
  ('20000000-0000-4000-a000-000000000001', 'owner@edit.test'),
  ('20000000-0000-4000-a000-000000000002', 'outsider@edit.test');

insert into public.company (id, name) values ('20000000-0000-4000-b000-000000000001', 'Edit Test Salon');
insert into public.location (id, company_id, name, timezone)
values ('20000000-0000-4000-c000-000000000001', '20000000-0000-4000-b000-000000000001', 'Edit Test Location', 'Europe/Brussels');
insert into public.company_membership (user_id, company_id, role_id)
select '20000000-0000-4000-a000-000000000001', '20000000-0000-4000-b000-000000000001', r.id
from public.role r where r.is_system and r.name = 'owner';

insert into public.staff (id, company_id, email) values
  ('20000000-0000-4000-d000-000000000001', '20000000-0000-4000-b000-000000000001', 's1@edit.test'),
  ('20000000-0000-4000-d000-000000000002', '20000000-0000-4000-b000-000000000001', 's2@edit.test');

insert into public.service (id, company_id, name, is_active) values
  ('20000000-0000-4000-e000-000000000001', '20000000-0000-4000-b000-000000000001', 'Cut', true),
  ('20000000-0000-4000-e000-000000000002', '20000000-0000-4000-b000-000000000001', 'Colour', true);

-- Cut has a phase recipe (20 busy + 10 free). Colour has none, so it falls
-- back to 30 busy (staff time) + 15 free.
insert into public.service_variant (id, company_id, service_id, name, price, client_duration_minutes, staff_duration_minutes, is_active) values
  ('20000000-0000-4000-f000-000000000001', '20000000-0000-4000-b000-000000000001', '20000000-0000-4000-e000-000000000001', 'Cut', 30, 30, 20, true),
  ('20000000-0000-4000-f000-000000000002', '20000000-0000-4000-b000-000000000001', '20000000-0000-4000-e000-000000000002', 'Colour', 20, 45, 30, true);
insert into public.service_variant_phase (company_id, service_variant_id, sequence, phase_type, duration_minutes) values
  ('20000000-0000-4000-b000-000000000001', '20000000-0000-4000-f000-000000000001', 0, 'busy', 20),
  ('20000000-0000-4000-b000-000000000001', '20000000-0000-4000-f000-000000000001', 1, 'free', 10);

insert into public.staff_service (company_id, location_id, staff_id, service_id) values
  ('20000000-0000-4000-b000-000000000001', '20000000-0000-4000-c000-000000000001', '20000000-0000-4000-d000-000000000001', '20000000-0000-4000-e000-000000000001'),
  ('20000000-0000-4000-b000-000000000001', '20000000-0000-4000-c000-000000000001', '20000000-0000-4000-d000-000000000001', '20000000-0000-4000-e000-000000000002'),
  ('20000000-0000-4000-b000-000000000001', '20000000-0000-4000-c000-000000000001', '20000000-0000-4000-d000-000000000002', '20000000-0000-4000-e000-000000000001');
insert into public.location_service (location_id, service_id) values
  ('20000000-0000-4000-c000-000000000001', '20000000-0000-4000-e000-000000000001'),
  ('20000000-0000-4000-c000-000000000001', '20000000-0000-4000-e000-000000000002');

insert into public.client (id, company_id, first_name, last_name) values
  ('20000000-0000-4000-a100-000000000001', '20000000-0000-4000-b000-000000000001', 'Ann', 'Client'),
  ('20000000-0000-4000-a100-000000000002', '20000000-0000-4000-b000-000000000001', 'Ben', 'Client');

insert into public.appointment (id, company_id, location_id, staff_id, client_id, price, start, "end", notes)
values ('20000000-0000-4000-a200-000000000001', '20000000-0000-4000-b000-000000000001', '20000000-0000-4000-c000-000000000001',
        '20000000-0000-4000-d000-000000000001', '20000000-0000-4000-a100-000000000001', 0,
        '2026-12-09 09:00', '2026-12-09 10:15', 'old note');
insert into public.appointment_segment (id, company_id, location_id, appointment_id, service_id, service_variant_id, staff_id, sequence, starts_at, ends_at, price) values
  ('20000000-0000-4000-a300-000000000001', '20000000-0000-4000-b000-000000000001', '20000000-0000-4000-c000-000000000001', '20000000-0000-4000-a200-000000000001',
   '20000000-0000-4000-e000-000000000001', '20000000-0000-4000-f000-000000000001', '20000000-0000-4000-d000-000000000001', 0,
   '2026-12-09 08:00+00', '2026-12-09 08:30+00', 30),
  ('20000000-0000-4000-a300-000000000002', '20000000-0000-4000-b000-000000000001', '20000000-0000-4000-c000-000000000001', '20000000-0000-4000-a200-000000000001',
   '20000000-0000-4000-e000-000000000002', '20000000-0000-4000-f000-000000000002', '20000000-0000-4000-d000-000000000001', 1,
   '2026-12-09 08:30+00', '2026-12-09 09:15+00', 20);

-- The second service is already checked out.
insert into public."order" (id, company_id, location_id)
values ('20000000-0000-4000-a400-000000000001', '20000000-0000-4000-b000-000000000001', '20000000-0000-4000-c000-000000000001');
insert into public.order_item (id, order_id, company_id, location_id, appointment_segment_id, quantity)
values ('20000000-0000-4000-a500-000000000001', '20000000-0000-4000-a400-000000000001', '20000000-0000-4000-b000-000000000001',
        '20000000-0000-4000-c000-000000000001', '20000000-0000-4000-a300-000000000002', 1);

create temp table call_result (name text primary key, result jsonb);
grant all on call_result to authenticated;

create temp view visit as
  select a.start, a."end", a.price, a.staff_id, a.client_id, a.notes,
         (select count(*) from public.appointment_segment s where s.appointment_id = a.id) as segments,
         (select count(*) from public.appointment_segment_phase p
            join public.appointment_segment s on s.id = p.appointment_segment_id
           where s.appointment_id = a.id) as phases
  from public.appointment a
  where a.id = '20000000-0000-4000-a200-000000000001';
grant select on visit to authenticated;

-- Unauthenticated and outsider calls.
set local role authenticated;
insert into call_result values ('anon', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"}]'));
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000002","role":"authenticated"}';
insert into call_result values ('outsider', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"}]'));
reset role;

select is((select result->>'error' from call_result where name = 'anon'), 'UNAUTHENTICATED', 'no user is refused');
select is((select result->>'error' from call_result where name = 'outsider'), 'NOT_FOUND', 'a user outside the salon cannot see the visit');

-- Successful edit: swap staff on the first service, move to the next day.
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('edit', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"},
    {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001"}]',
  '20000000-0000-4000-a100-000000000002', ' ben@edit.test ', 'new note', 'staff note', null));
reset role;

select is((select result->>'error' from call_result where name = 'edit'), null, 'owner edit succeeds');
select is((select result->>'start' from call_result where name = 'edit'), '2026-12-10T10:00:00', 'returns the wall-clock start');
select is((select result->>'end' from call_result where name = 'edit'), '2026-12-10T11:15:00', 'returns the wall-clock end (30 + 45 minutes)');
select results_eq(
  'select start, "end", price, staff_id, client_id, notes, segments, phases from visit',
  $$values ('2026-12-10 10:00'::timestamp, '2026-12-10 11:15'::timestamp, 50::numeric,
            '20000000-0000-4000-d000-000000000002'::uuid, '20000000-0000-4000-a100-000000000002'::uuid,
            'new note'::text, 2::bigint, 4::bigint)$$,
  'header, segments and phases are rewritten together'
);
select is((select client_email from public.appointment where id = '20000000-0000-4000-a200-000000000001'), 'ben@edit.test', 'client email is trimmed');
select results_eq(
  $$select id, starts_at, ends_at, price from public.appointment_segment
    where appointment_id = '20000000-0000-4000-a200-000000000001' order by sequence$$,
  $$values ('20000000-0000-4000-a300-000000000001'::uuid, '2026-12-10 09:00+00'::timestamptz, '2026-12-10 09:30+00'::timestamptz, 30::numeric),
           ('20000000-0000-4000-a300-000000000002'::uuid, '2026-12-10 09:30+00'::timestamptz, '2026-12-10 10:15+00'::timestamptz, 20::numeric)$$,
  'segments keep their ids and use the location time zone'
);
select results_eq(
  $$select p.phase_type, p.starts_at, p.ends_at, p.staff_id from public.appointment_segment_phase p
    join public.appointment_segment s on s.id = p.appointment_segment_id
    where s.appointment_id = '20000000-0000-4000-a200-000000000001' order by p.starts_at$$,
  $$values ('busy'::text, '2026-12-10 09:00+00'::timestamptz, '2026-12-10 09:20+00'::timestamptz, '20000000-0000-4000-d000-000000000002'::uuid),
           ('free'::text, '2026-12-10 09:20+00'::timestamptz, '2026-12-10 09:30+00'::timestamptz, '20000000-0000-4000-d000-000000000002'::uuid),
           ('busy'::text, '2026-12-10 09:30+00'::timestamptz, '2026-12-10 10:00+00'::timestamptz, '20000000-0000-4000-d000-000000000001'::uuid),
           ('free'::text, '2026-12-10 10:00+00'::timestamptz, '2026-12-10 10:15+00'::timestamptz, '20000000-0000-4000-d000-000000000001'::uuid)$$,
  'phases follow the catalog recipe, or busy/free from the durations'
);
select is(
  (select appointment_segment_id from public.order_item where id = '20000000-0000-4000-a500-000000000001'),
  '20000000-0000-4000-a300-000000000002'::uuid,
  'the order item still points at its segment'
);

-- Failing edits change nothing.
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('remove_checked_out', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-11 12:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"}]',
  null, null, 'should not stick', null, null));
insert into call_result values ('unqualified', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-11 12:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"},
    {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000002"}]',
  null, null, 'should not stick', null, null));
insert into call_result values ('missing_staff', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-11 12:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001"}]'));
insert into call_result values ('no_segments', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-11 12:00', '[]'));
reset role;

select is((select result->>'error' from call_result where name = 'remove_checked_out'), 'SEGMENT_CHECKED_OUT', 'removing a checked-out service is refused');
select is((select result->>'error' from call_result where name = 'unqualified'), 'STAFF_NOT_QUALIFIED', 'unqualified staff is refused');
select is((select result->>'error' from call_result where name = 'missing_staff'), 'INVALID_SEGMENT', 'a segment without staff is refused');
select is((select result->>'error' from call_result where name = 'no_segments'), 'NO_SEGMENTS', 'an empty visit is refused');
select results_eq(
  'select start, price, notes, segments, phases from visit',
  $$values ('2026-12-10 10:00'::timestamp, 50::numeric, 'new note'::text, 2::bigint, 4::bigint)$$,
  'refused edits leave the visit untouched'
);

-- Add a third service, then remove it again.
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('add', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"},
    {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001"},
    {"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"}]',
  null, null, 'three', null, null));
reset role;
select results_eq('select "end", price, segments, phases from visit',
  $$values ('2026-12-10 11:45'::timestamp, 80::numeric, 3::bigint, 6::bigint)$$, 'adding a service appends a segment');

set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('remove', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"},
    {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001"}]',
  null, null, 'two', null, null));
reset role;
select results_eq('select "end", price, client_id, segments, phases from visit',
  $$values ('2026-12-10 11:15'::timestamp, 50::numeric, '20000000-0000-4000-a100-000000000002'::uuid, 2::bigint, 4::bigint)$$,
  'removing an unpaid service deletes its segment and keeps the client when none is passed');

-- Retired services stay editable where they already are, but cannot be added.
update public.service_variant set is_active = false where id = '20000000-0000-4000-f000-000000000002';
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('retired_kept', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 11:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"},
    {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001"}]'));
insert into call_result values ('retired_added', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 11:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001"},
    {"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"}]'));
reset role;
select is((select result->>'error' from call_result where name = 'retired_kept'), null, 'a retired service already on the visit can stay');
select is((select result->>'error' from call_result where name = 'retired_added'), 'INVALID_SERVICE_VARIANT', 'a retired service cannot be moved to a new position');

-- Inactive staff cannot be booked, but keep the visits they already have.
-- The visit is on staff 2 (Cut) and staff 1 (Colour).
update public.service_variant set is_active = true where id = '20000000-0000-4000-f000-000000000002';
update public.staff set status = 'Inactive' where id = '20000000-0000-4000-d000-000000000002';
create temp table visits_before as select count(*) as n from public.appointment;
insert into call_result values ('inactive_online', public.create_appointment(
  p_company_id := '20000000-0000-4000-b000-000000000001',
  p_staff_id := '20000000-0000-4000-d000-000000000002',
  p_client_id := '20000000-0000-4000-a100-000000000001',
  p_price := 0, p_notes := null, p_duration_in_minutes := 30,
  p_start := '2026-12-14 09:00+00', p_end := '2026-12-14 09:00+00'::timestamptz + interval '30 minutes',
  p_actual_start := '2026-12-14 09:00+00', p_actual_end := '2026-12-14 09:00+00'::timestamptz + interval '30 minutes',
  p_image_path := null,
  p_segments := '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"}]',
  p_location_id := '20000000-0000-4000-c000-000000000001'));
insert into call_result values ('inactive_salon', public.create_appointment_staff(
  p_company_id := '20000000-0000-4000-b000-000000000001',
  p_staff_id := '20000000-0000-4000-d000-000000000002',
  p_client_id := '20000000-0000-4000-a100-000000000001',
  p_price := 0, p_notes := null, p_duration_in_minutes := 30,
  p_start := '2026-12-14 09:00+00', p_end := '2026-12-14 09:00+00'::timestamptz + interval '30 minutes',
  p_actual_start := '2026-12-14 09:00+00', p_actual_end := '2026-12-14 09:00+00'::timestamptz + interval '30 minutes',
  p_image_path := null,
  p_segments := '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"}]',
  p_location_id := '20000000-0000-4000-c000-000000000001'));
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('inactive_kept', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 13:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"},{"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001"}]'));
insert into call_result values ('inactive_leaves', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 13:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"},{"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001"}]'));
insert into call_result values ('inactive_moved_to', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 14:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"},{"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001"}]'));
reset role;
select is((select result->>'error' from call_result where name = 'inactive_online'), 'STAFF_INACTIVE', 'clients cannot book inactive staff');
select is((select result->>'error' from call_result where name = 'inactive_salon'), 'STAFF_INACTIVE', 'the salon cannot book inactive staff');
select is((select count(*) from public.appointment), (select n from visits_before), 'refused bookings leave no appointment behind');
select is((select result->>'error' from call_result where name = 'inactive_kept'), null, 'a visit inactive staff already have can still be moved in time');
select is((select result->>'error' from call_result where name = 'inactive_leaves'), null, 'a visit can be moved away from inactive staff');
select is((select result->>'error' from call_result where name = 'inactive_moved_to'), 'STAFF_INACTIVE', 'a visit cannot be moved to inactive staff');
select is((select start from visit), '2026-12-10 13:00'::timestamp, 'the refused move leaves the visit untouched');

-- Only 'Inactive' blocks: no status and leave stay bookable.
insert into public.staff_schedule_rule (company_id, staff_id, location_id, day_of_week, start_time, end_time)
select '20000000-0000-4000-b000-000000000001', '20000000-0000-4000-d000-000000000002', '20000000-0000-4000-c000-000000000001', d, '08:00', '20:00'
from generate_series(0, 6) d;
update public.staff set status = 'On Leave' where id = '20000000-0000-4000-d000-000000000002';
insert into call_result values ('on_leave', public.create_appointment(
  p_company_id := '20000000-0000-4000-b000-000000000001',
  p_staff_id := '20000000-0000-4000-d000-000000000002',
  p_client_id := '20000000-0000-4000-a100-000000000001',
  p_price := 0, p_notes := null, p_duration_in_minutes := 30,
  p_start := '2026-12-14 09:00+00', p_end := '2026-12-14 09:00+00'::timestamptz + interval '30 minutes',
  p_actual_start := '2026-12-14 09:00+00', p_actual_end := '2026-12-14 09:00+00'::timestamptz + interval '30 minutes',
  p_image_path := null,
  p_segments := '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"}]',
  p_location_id := '20000000-0000-4000-c000-000000000001'));
update public.staff set status = null where id = '20000000-0000-4000-d000-000000000002';
insert into call_result values ('no_status', public.create_appointment(
  p_company_id := '20000000-0000-4000-b000-000000000001',
  p_staff_id := '20000000-0000-4000-d000-000000000002',
  p_client_id := '20000000-0000-4000-a100-000000000001',
  p_price := 0, p_notes := null, p_duration_in_minutes := 30,
  p_start := '2026-12-14 11:00+00', p_end := '2026-12-14 11:00+00'::timestamptz + interval '30 minutes',
  p_actual_start := '2026-12-14 11:00+00', p_actual_end := '2026-12-14 11:00+00'::timestamptz + interval '30 minutes',
  p_image_path := null,
  p_segments := '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"}]',
  p_location_id := '20000000-0000-4000-c000-000000000001'));
update public.staff set status = 'Active' where id = '20000000-0000-4000-d000-000000000002';
insert into call_result values ('active_again', public.create_appointment(
  p_company_id := '20000000-0000-4000-b000-000000000001',
  p_staff_id := '20000000-0000-4000-d000-000000000002',
  p_client_id := '20000000-0000-4000-a100-000000000001',
  p_price := 0, p_notes := null, p_duration_in_minutes := 30,
  p_start := '2026-12-14 13:00+00', p_end := '2026-12-14 13:00+00'::timestamptz + interval '30 minutes',
  p_actual_start := '2026-12-14 13:00+00', p_actual_end := '2026-12-14 13:00+00'::timestamptz + interval '30 minutes',
  p_image_path := null,
  p_segments := '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000002"}]',
  p_location_id := '20000000-0000-4000-c000-000000000001'));
select is((select result->>'error' from call_result where name = 'on_leave'), null, 'staff on leave stay bookable');
select is((select result->>'error' from call_result where name = 'no_status'), null, 'staff without a status stay bookable');
select is((select result->>'error' from call_result where name = 'active_again'), null, 'staff made active again can be booked');

-- set_service_variant_phases
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000002","role":"authenticated"}';
insert into call_result values ('phases_outsider', public.set_service_variant_phases(
  '20000000-0000-4000-f000-000000000001', '[{"phase_type":"busy","duration_minutes":15}]'));
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('phases_ok', public.set_service_variant_phases(
  '20000000-0000-4000-f000-000000000001',
  '[{"phase_type":"busy","duration_minutes":15,"label":"Wash"},{"phase_type":"free","duration_minutes":0},{"phase_type":"buffer","duration_minutes":5}]'));
insert into call_result values ('phases_no_busy', public.set_service_variant_phases(
  '20000000-0000-4000-f000-000000000001', '[{"phase_type":"free","duration_minutes":15}]'));
insert into call_result values ('phases_bad_type', public.set_service_variant_phases(
  '20000000-0000-4000-f000-000000000001', '[{"phase_type":"busy","duration_minutes":15},{"phase_type":"nap","duration_minutes":5}]'));
reset role;

select is((select result->>'error' from call_result where name = 'phases_outsider'), 'NOT_FOUND', 'outsiders cannot see or change phases');
select is((select (result->>'count')::int from call_result where name = 'phases_ok'), 2, 'zero-length phases are dropped');
select results_eq(
  $$select sequence, phase_type, duration_minutes, label from public.service_variant_phase
    where service_variant_id = '20000000-0000-4000-f000-000000000001' order by sequence$$,
  $$values (0, 'busy'::text, 15::numeric, 'Wash'::text), (1, 'buffer'::text, 5::numeric, null::text)$$,
  'phases are replaced and renumbered'
);
select is((select result->>'error' from call_result where name = 'phases_no_busy'), 'NO_BUSY_PHASE', 'a recipe needs a busy phase');
select is((select result->>'error' from call_result where name = 'phases_bad_type'), 'INVALID_PHASES', 'unknown phase types are refused');
select is(
  (select count(*)::int from public.service_variant_phase where service_variant_id = '20000000-0000-4000-f000-000000000001'),
  2, 'refused phase edits keep the old recipe'
);

select ok(not has_function_privilege('anon', 'public.staff_update_appointment(uuid, timestamp without time zone, jsonb, uuid, text, text, text, text, uuid, boolean, text, text)', 'execute'), 'anon cannot edit appointments');
select ok(has_function_privilege('authenticated', 'public.staff_update_appointment(uuid, timestamp without time zone, jsonb, uuid, text, text, text, text, uuid, boolean, text, text)', 'execute'), 'authenticated can edit appointments');
select ok(not has_function_privilege('anon', 'public.set_service_variant_phases(uuid, jsonb)', 'execute'), 'anon cannot change phases');
select ok(has_function_privilege('authenticated', 'public.set_service_variant_phases(uuid, jsonb)', 'execute'), 'authenticated can change phases');

select * from finish();
rollback;
