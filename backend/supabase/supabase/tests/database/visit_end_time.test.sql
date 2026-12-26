begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(14);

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

-- Every phase of a visit, in order: type and wall-clock times.
create temp view visit_phases as
  select a.notes, a."end",
         string_agg(p.phase_type || ' ' || to_char(p.starts_at at time zone 'Europe/Brussels', 'HH24:MI') || '-' ||
                    to_char(p.ends_at at time zone 'Europe/Brussels', 'HH24:MI'), ', ' order by s.sequence, p.sequence) as phases,
         (array_agg(to_char(s.ends_at at time zone 'Europe/Brussels', 'HH24:MI') order by s.sequence desc))[1] as last_end
  from public.appointment a
  join public.appointment_segment s on s.appointment_id = a.id
  join public.appointment_segment_phase p on p.appointment_segment_id = s.id
  group by a.id;
grant select on visit_phases to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('plain', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"}, {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001"}]', null, null, 'plain'));
reset role;
select results_eq($$select "end", phases from visit_phases where notes = 'plain'$$,
  $$values ('2026-12-10 11:15'::timestamp, 'busy 10:00-10:20, free 10:20-10:30, busy 10:30-11:00, free 11:00-11:15'::text)$$, 'without an end the catalog durations apply');

set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('longer', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"}, {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001","end":"2026-12-10T11:45:00"}]', null, null, 'longer'));
reset role;
select results_eq($$select "end", phases from visit_phases where notes = 'longer'$$,
  $$values ('2026-12-10 11:45'::timestamp, 'busy 10:00-10:20, free 10:20-10:30, busy 10:30-11:30, free 11:30-11:45'::text)$$, 'extra time goes to the last busy phase');

select is((select result->>'end' from call_result where name = 'longer'), '2026-12-10T11:45:00', 'returns the chosen end');

set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('shorter', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"}, {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001","end":"2026-12-10T11:05:00"}]', null, null, 'shorter'));
reset role;
select results_eq($$select "end", phases from visit_phases where notes = 'shorter'$$,
  $$values ('2026-12-10 11:05'::timestamp, 'busy 10:00-10:20, free 10:20-10:30, busy 10:30-11:00, free 11:00-11:05'::text)$$, 'less time comes off the end');

set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('shortest', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"}, {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001","end":"2026-12-10T10:40:00"}]', null, null, 'shortest'));
reset role;
select results_eq($$select "end", phases from visit_phases where notes = 'shortest'$$,
  $$values ('2026-12-10 10:40'::timestamp, 'busy 10:00-10:20, free 10:20-10:30, busy 10:30-10:40'::text)$$, 'phases past the end are dropped');

set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('too early', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"}, {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001","end":"2026-12-10T10:30:00"}]', null, null, 'too early'));
insert into call_result values ('too late', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"}, {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001","end":"2026-12-12T10:30:00"}]', null, null, 'too late'));
reset role;
select is((select result->>'error' from call_result where name = 'too early'), 'INVALID_END', 'an end before the last treatment starts is refused');
select is((select result->>'error' from call_result where name = 'too late'), 'INVALID_END', 'an end days later is refused');
select results_eq($$select "end" from visit_phases where notes = 'shortest'$$, $$values ('2026-12-10 10:40'::timestamp)$$, 'refused edits leave the visit untouched');

-- A buffer after the visit moves along; it is not client time.
insert into public.service_variant_phase (company_id, service_variant_id, sequence, phase_type, duration_minutes)
values ('20000000-0000-4000-b000-000000000001', '20000000-0000-4000-f000-000000000001', 2, 'buffer', 5);
insert into call_result values ('new plain', public.create_appointment_staff(
  p_company_id => '20000000-0000-4000-b000-000000000001', p_staff_id => '20000000-0000-4000-d000-000000000001',
  p_client_id => null, p_price => 0, p_notes => 'new plain', p_duration_in_minutes => 30,
  p_start => '2026-12-12T10:00:00Z', p_end => '2026-12-12T11:00:00Z',
  p_actual_start => '2026-12-12T10:00:00Z', p_actual_end => '2026-12-12T11:00:00Z', p_image_path => null,
  p_segments => '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001"}]', p_first_name => 'Walk', p_location_id => '20000000-0000-4000-c000-000000000001'));
insert into call_result values ('new longer', public.create_appointment_staff(
  p_company_id => '20000000-0000-4000-b000-000000000001', p_staff_id => '20000000-0000-4000-d000-000000000001',
  p_client_id => null, p_price => 0, p_notes => 'new longer', p_duration_in_minutes => 30,
  p_start => '2026-12-12T10:00:00Z', p_end => '2026-12-12T11:00:00Z',
  p_actual_start => '2026-12-12T10:00:00Z', p_actual_end => '2026-12-12T11:00:00Z', p_image_path => null,
  p_segments => '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001","end":"2026-12-12T11:00:00"}]', p_first_name => 'Walk', p_location_id => '20000000-0000-4000-c000-000000000001'));
insert into call_result values ('new shorter', public.create_appointment_staff(
  p_company_id => '20000000-0000-4000-b000-000000000001', p_staff_id => '20000000-0000-4000-d000-000000000001',
  p_client_id => null, p_price => 0, p_notes => 'new shorter', p_duration_in_minutes => 30,
  p_start => '2026-12-12T10:00:00Z', p_end => '2026-12-12T11:00:00Z',
  p_actual_start => '2026-12-12T10:00:00Z', p_actual_end => '2026-12-12T11:00:00Z', p_image_path => null,
  p_segments => '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001","end":"2026-12-12T10:15:00"}]', p_first_name => 'Walk', p_location_id => '20000000-0000-4000-c000-000000000001'));
insert into call_result values ('new wrong', public.create_appointment_staff(
  p_company_id => '20000000-0000-4000-b000-000000000001', p_staff_id => '20000000-0000-4000-d000-000000000001',
  p_client_id => null, p_price => 0, p_notes => 'new wrong', p_duration_in_minutes => 30,
  p_start => '2026-12-12T10:00:00Z', p_end => '2026-12-12T11:00:00Z',
  p_actual_start => '2026-12-12T10:00:00Z', p_actual_end => '2026-12-12T11:00:00Z', p_image_path => null,
  p_segments => '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001","end":"2026-12-12T09:00:00"}]', p_first_name => 'Walk', p_location_id => '20000000-0000-4000-c000-000000000001'));
select results_eq($$select "end", last_end, phases from visit_phases where notes = 'new plain'$$,
  $$values ('2026-12-12 10:30'::timestamp, '10:30'::text, 'busy 10:00-10:20, free 10:20-10:30, buffer 10:30-10:35'::text)$$, 'a new visit without an end is unchanged');
select results_eq($$select "end", last_end, phases from visit_phases where notes = 'new longer'$$,
  $$values ('2026-12-12 11:00'::timestamp, '11:00'::text, 'busy 10:00-10:50, free 10:50-11:00, buffer 11:00-11:05'::text)$$, 'a new visit can be longer');
select results_eq($$select "end", last_end, phases from visit_phases where notes = 'new shorter'$$,
  $$values ('2026-12-12 10:15'::timestamp, '10:15'::text, 'busy 10:00-10:15, buffer 10:15-10:20'::text)$$, 'a new visit can be shorter');
select is((select result->>'error' from call_result where name = 'new wrong'), 'INVALID_END', 'a new visit cannot end before it starts');
select is((select count(*) from public.appointment where notes = 'new wrong'), 0::bigint, 'a refused visit is not kept');

set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-a000-000000000001","role":"authenticated"}';
insert into call_result values ('edit with buffer', public.staff_update_appointment(
  '20000000-0000-4000-a200-000000000001', '2026-12-10 10:00',
  '[{"service_variant_id":"20000000-0000-4000-f000-000000000001","staff_id":"20000000-0000-4000-d000-000000000001","end":"2026-12-10T10:40:00"}, {"service_variant_id":"20000000-0000-4000-f000-000000000002","staff_id":"20000000-0000-4000-d000-000000000001"}]', null, null, 'edit with buffer'));
reset role;
select results_eq($$select "end", phases from visit_phases where notes = 'edit with buffer'$$,
  $$values ('2026-12-10 11:30'::timestamp, 'busy 10:00-10:30, free 10:30-10:40, buffer 10:40-10:45, busy 10:45-11:15, free 11:15-11:30'::text)$$, 'the next treatment starts after the moved one');

select * from finish();
rollback;
