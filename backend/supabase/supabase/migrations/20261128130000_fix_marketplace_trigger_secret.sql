-- ---------------------------------------------------------------------------
-- Three marketplace sync triggers were created with the literal
-- __MARKETPLACE_WEBHOOK_SECRET__ placeholder as their bearer token, so
-- marketplace-sync rejects every call they make (webhookSecretMatches refuses
-- the placeholder). Affected: marketplace_sync_location_category,
-- marketplace_sync_service_translation,
-- marketplace_sync_service_variant_translation.
--
-- The secret is copied from marketplace_sync_service_write, which carries the
-- configured value, so it never has to appear in this file. Each broken
-- trigger is recreated from its own definition with only the token replaced.
-- On a database without a configured secret (fresh local reset) this is a
-- no-op.
-- ---------------------------------------------------------------------------

do $$
declare
  placeholder constant text := '__MARKETPLACE_WEBHOOK_SECRET__';
  token text;
  t record;
  remaining int;
begin
  select substring(pg_get_triggerdef(tr.oid) from '"Authorization":"Bearer ([^"]+)"')
    into token
  from pg_trigger tr
  where tr.tgrelid = 'public.service'::regclass
    and tr.tgname = 'marketplace_sync_service_write';

  if token is null or token = placeholder then
    raise notice 'marketplace_sync_service_write has no configured secret; nothing to repair';
    return;
  end if;

  for t in
    select tr.oid, tr.tgname, tr.tgrelid::regclass as rel, tr.tgenabled
    from pg_trigger tr
    join pg_proc p on p.oid = tr.tgfoid
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'supabase_functions'
      and p.proname = 'http_request'
      and not tr.tgisinternal
      and position(placeholder in pg_get_triggerdef(tr.oid)) > 0
  loop
    execute replace(
      replace(pg_get_triggerdef(t.oid), 'CREATE TRIGGER', 'CREATE OR REPLACE TRIGGER'),
      placeholder,
      token
    );
    if t.tgenabled = 'D' then
      execute format('alter table %s disable trigger %I', t.rel, t.tgname);
    end if;
    raise notice 'repaired %', t.tgname;
  end loop;

  select count(*) into remaining
  from pg_trigger tr
  join pg_proc p on p.oid = tr.tgfoid
  where p.proname = 'http_request'
    and not tr.tgisinternal
    and position(placeholder in pg_get_triggerdef(tr.oid)) > 0;

  if remaining > 0 then
    raise exception '% http_request triggers still carry the marketplace secret placeholder', remaining;
  end if;
end
$$;
