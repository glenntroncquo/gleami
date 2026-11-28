-- Local development seed. Runs after migrations on `supabase db reset`;
-- never runs against live.
--
-- Sign in as owner@gleami.local / password123.
--
-- The marketplace webhook triggers point at production edge functions, so
-- they are disabled while seeding.

alter table public.location disable trigger marketplace_sync_location_write;
alter table public.service disable trigger marketplace_sync_service_write;
alter table public.location_service disable trigger marketplace_sync_location_service;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
) values (
  '00000000-0000-0000-0000-000000000000',
  '00000000-0000-4000-a000-000000000001',
  'authenticated', 'authenticated', 'owner@gleami.local',
  extensions.crypt('password123', extensions.gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(),
  '', '', '', ''
);

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
values (
  '00000000-0000-4000-a000-000000000001',
  '00000000-0000-4000-a000-000000000001',
  '00000000-0000-4000-a000-000000000001',
  'email',
  '{"sub":"00000000-0000-4000-a000-000000000001","email":"owner@gleami.local","email_verified":true}',
  now(), now(), now()
);

insert into public.company (id, name, email, country, city, slug, setup_status)
values ('00000000-0000-4000-b000-000000000001', 'Demo Salon', 'owner@gleami.local', 'BE', 'Gent', 'demo-salon', 'established');

insert into public.location (id, company_id, name, slug, country, city, street, postal_code, timezone, is_primary, is_active, is_listed)
values ('00000000-0000-4000-c000-000000000001', '00000000-0000-4000-b000-000000000001', 'Demo Salon Gent', 'demo-salon-gent', 'BE', 'Gent', 'Korenmarkt 1', '9000', 'Europe/Brussels', true, true, false);

insert into public.staff (id, user_id, company_id, first_name, last_name, email)
values ('00000000-0000-4000-d000-000000000001', '00000000-0000-4000-a000-000000000001', '00000000-0000-4000-b000-000000000001', 'Demo', 'Owner', 'owner@gleami.local');

-- System roles come from the baseline migration: company "owner", location "manager".
insert into public.company_membership (user_id, company_id, role_id)
values ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-b000-000000000001', 'a3dcab36-ce06-447a-8ae2-403c319e03f7');

insert into public.location_membership (user_id, location_id, staff_id, role_id)
values ('00000000-0000-4000-a000-000000000001', '00000000-0000-4000-c000-000000000001', '00000000-0000-4000-d000-000000000001', '27f54023-bd8b-4962-a681-21a2c6359619');

insert into public.service (id, company_id, name, is_active)
values ('00000000-0000-4000-e000-000000000001', '00000000-0000-4000-b000-000000000001', 'Knippen', true);

insert into public.service_variant (company_id, service_id, name, price, client_duration_minutes, staff_duration_minutes, is_active)
values ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-e000-000000000001', 'Standaard', 35, 30, 30, true);

insert into public.location_service (location_id, service_id)
values ('00000000-0000-4000-c000-000000000001', '00000000-0000-4000-e000-000000000001');

alter table public.location enable trigger marketplace_sync_location_write;
alter table public.service enable trigger marketplace_sync_service_write;
alter table public.location_service enable trigger marketplace_sync_location_service;
