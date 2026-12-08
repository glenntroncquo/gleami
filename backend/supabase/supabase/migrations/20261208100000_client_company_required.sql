-- Every client insert now names its salon. The salon apps send company_id
-- since the per-salon client release, so the fallback that filled in the
-- user's only salon is removed; an insert without company_id fails on the
-- NOT NULL constraint.
create or replace function private.client_prepare()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public', 'pg_temp'
as $$
begin
  new.email := nullif(lower(btrim(new.email)), '');

  if tg_op = 'UPDATE' and new.company_id is distinct from old.company_id then
    raise exception 'client.company_id cannot change' using errcode = '42501';
  end if;

  if (tg_op = 'INSERT' and new.user_id is null)
     or (tg_op = 'UPDATE' and new.email is distinct from old.email) then
    new.user_id := (
      select u.id
      from auth.users u
      where new.email is not null
        and lower(u.email) = new.email
        and u.email_confirmed_at is not null
      order by u.created_at
      limit 1
    );
  end if;

  return new;
end
$$;
