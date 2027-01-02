-- Notify Gleami when a salon owner membership is created (signup complete).
-- Fires only for the company-scoped system owner role, on the last durable
-- step of register-salon-owner, so rolled-back signups never mail.
--
-- Auth matches other internal webhooks: copy x-internal-secret from
-- appointment_insert_sync_timetree_create so the live secret is never written
-- into this file. Fresh databases keep the placeholder.

do $$
declare
  secret text;
  headers text;
  owner_role_id uuid;
begin
  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'supabase_functions'
      and p.proname = 'http_request'
  ) then
    raise exception 'supabase_functions.http_request() is missing. Database webhooks are not available on this database.';
  end if;

  select r.id
    into owner_role_id
  from public.role r
  where r.name = 'owner'
    and r.is_system is true
    and r.scope = 'company'
  limit 1;

  if owner_role_id is null then
    raise exception 'system owner role (name=owner, is_system, scope=company) is missing';
  end if;

  select substring(pg_get_triggerdef(tr.oid) from '"x-internal-secret":"([^"]+)"')
    into secret
  from pg_trigger tr
  where not tr.tgisinternal
    and tr.tgname = 'appointment_insert_sync_timetree_create';

  if secret is null or secret = '' then
    secret := '__INTERNAL_WEBHOOK_SECRET__';
  end if;

  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'x-internal-secret', secret
  )::text;

  drop trigger if exists company_membership_owner_signup_notify on public.company_membership;
  execute format(
    $fmt$
      create trigger company_membership_owner_signup_notify
      after insert on public.company_membership
      for each row
      when (NEW.role_id = %L::uuid)
      execute function supabase_functions.http_request(%L, %L, %L, %L, %L)
    $fmt$,
    owner_role_id,
    'https://kvhinnhnwgvdpzggdnxs.supabase.co/functions/v1/notify-salon-signup',
    'POST',
    headers,
    '{}',
    '5000'
  );
end
$$;
