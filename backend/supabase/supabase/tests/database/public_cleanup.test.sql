begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(12);

insert into public.company (id, name) values
  ('40000000-0000-4000-b000-000000000001', 'Styled salon'),
  ('40000000-0000-4000-b000-000000000002', 'Plain salon');
insert into public.company_integrations (company_id, integration_type, config, api_key, api_password) values
  ('40000000-0000-4000-b000-000000000001', 'booking', '{"styles": {"primaryColor": "#123456"}}', null, null),
  ('40000000-0000-4000-b000-000000000001', 'scrada', '{}', 'key-secret', 'password-secret'),
  ('40000000-0000-4000-b000-000000000002', 'booking', '{"styles": "not an object"}', null, null);

-- Booking widget visitors are not logged in.
set local role anon;
select is(
  public.booking_widget_theme('40000000-0000-4000-b000-000000000001'),
  '{"primaryColor": "#123456"}'::jsonb,
  'a visitor gets the saved widget styles of a salon'
);
select is(
  public.booking_widget_theme('40000000-0000-4000-b000-000000000002'),
  null,
  'styles that are not an object are ignored'
);
select is(
  public.booking_widget_theme('40000000-0000-4000-b000-00000000ffff'),
  null,
  'a salon without a booking integration has no styles'
);
select is(
  (select count(*)::int from public.company_integrations),
  0,
  'a visitor still cannot read company_integrations'
);
reset role;

select hasnt_table('public', 'rate_limit_counter', 'the rate limit table is gone');
select hasnt_table('public', 'stripe_event', 'the unused stripe_event table is gone');
select hasnt_function('public', 'check_rate_limit', 'the rate limit function is gone');

select is(
  (select array_agg(c.relname order by c.relname)
   from pg_class c
   where c.relnamespace = 'public'::regnamespace
     and c.relkind in ('r', 'p', 'v', 'm')
     and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
     and (has_table_privilege('anon', c.oid, 'INSERT')
       or has_table_privilege('anon', c.oid, 'UPDATE')
       or has_table_privilege('anon', c.oid, 'DELETE')
       or has_table_privilege('anon', c.oid, 'TRUNCATE'))),
  null,
  'anon cannot write to any public table outside extensions'
);
select is(
  (select array_agg(c.relname order by c.relname)
   from pg_class c
   where c.relnamespace = 'public'::regnamespace
     and c.relkind in ('r', 'p')
     and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
     and has_table_privilege('authenticated', c.oid, 'TRUNCATE')),
  null,
  'authenticated cannot truncate any public table outside extensions'
);
select ok(
  has_table_privilege('authenticated', 'public.client', 'INSERT')
  and has_table_privilege('authenticated', 'public.appointment', 'UPDATE')
  and has_table_privilege('anon', 'public.appointment', 'SELECT'),
  'row-level security still decides normal reads and writes'
);

create table public.cleanup_default_privileges_probe (id int);
select ok(
  not has_table_privilege('anon', 'public.cleanup_default_privileges_probe', 'INSERT')
  and has_table_privilege('anon', 'public.cleanup_default_privileges_probe', 'SELECT'),
  'new tables do not give anon write access'
);
select ok(
  not has_table_privilege('authenticated', 'public.cleanup_default_privileges_probe', 'TRUNCATE')
  and has_table_privilege('authenticated', 'public.cleanup_default_privileges_probe', 'INSERT'),
  'new tables do not give authenticated truncate'
);

select * from finish();
rollback;
