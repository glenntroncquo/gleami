-- Clients belong to one salon.
--
-- Until now a client row was global: one row per email, shared by every salon
-- the person visited, and every public booking overwrote its name and phone.
-- From here on each salon (company) owns its own client rows:
--   * client.company_id is required and an email is unique per salon;
--   * bookings find or create the salon's row by email and never edit it;
--     what the customer typed is kept on appointment.booked_contact;
--   * the marketplace login (auth.users) is linked through client.user_id, only
--     by a verified email.
--
-- Data: rows used by several salons are copied once per extra salon (the salon
-- with the most clients keeps the original id), approved duplicates are merged,
-- unused rows without a salon are deleted, and emails are stored lowercase.

alter table public.appointment add column booked_contact jsonb;
comment on column public.appointment.booked_contact is
  'Name, email and phone exactly as typed when the visit was booked. The client row itself is never changed by a booking.';

alter table public.client
  add column company_id uuid references public.company(id) on update cascade on delete cascade;

alter table public.client drop constraint client_email_key;

-- Repointing visits must not send update emails or calendar syncs.
alter table public.appointment disable trigger appointment_update_email;
alter table public.appointment disable trigger appointment_update_sync_timetree_cancel;
alter table public.appointment disable trigger appointment_update_sync_timetree_update;

update public.client
set email = nullif(lower(btrim(email)), '')
where email is distinct from nullif(lower(btrim(email)), '');

-- Two different people (Kris and Lise Geirnaert) shared one email; Kris keeps it.
update public.client
set email = null, updated_at = now()
where id = '70a41b6a-959a-43b1-ae35-5f9324122914';

-- Which salons use each client, and how often.
create temp table client_ref as
select r.client_id, r.company_id, count(*)::int as uses
from (
  select cl.client_id, l.company_id
  from public.client_location cl
  join public.location l on l.id = cl.location_id
  union all
  select a.client_id, a.company_id from public.appointment a where a.client_id is not null
  union all
  select o.client_id, coalesce(o.company_id, l.company_id)
  from public."order" o
  left join public.location l on l.id = o.location_id
  where o.client_id is not null
  union all
  select n.client_id, n.company_id from public.client_notes n
  union all
  select h.client_id, h.company_id from public.booking_hold h where h.client_id is not null
  union all
  select rc.referrer_client_id, rc.company_id from public.referral_code rc where rc.referrer_client_id is not null
  union all
  select rr.referred_client_id, rr.company_id from public.referral_redemption rr
  union all
  select rr.referrer_client_id, rr.company_id from public.referral_redemption rr where rr.referrer_client_id is not null
) r
where r.company_id is not null
group by r.client_id, r.company_id;

create temp table client_home as
select distinct on (r.client_id) r.client_id, r.company_id
from client_ref r
join (
  select company_id, count(*) as clients from client_ref group by company_id
) salon on salon.company_id = r.company_id
order by r.client_id, salon.clients desc, r.uses desc, r.company_id;

update public.client c
set company_id = h.company_id
from client_home h
where h.client_id = c.id;

do $$
declare
  v_ref record;
  v_copy uuid;
begin
  for v_ref in
    select r.client_id, r.company_id
    from client_ref r
    join client_home h on h.client_id = r.client_id
    where r.company_id <> h.company_id
    order by r.client_id, r.company_id
  loop
    insert into public.client (company_id, first_name, last_name, email, phone, created_at, updated_at, user_id)
    select v_ref.company_id, c.first_name, c.last_name, c.email, c.phone, c.created_at, now(), c.user_id
    from public.client c
    where c.id = v_ref.client_id
    returning id into v_copy;

    update public.appointment set client_id = v_copy
    where client_id = v_ref.client_id and company_id = v_ref.company_id;

    update public."order" o set client_id = v_copy
    where o.client_id = v_ref.client_id
      and coalesce(o.company_id, (select l.company_id from public.location l where l.id = o.location_id)) = v_ref.company_id;

    update public.client_notes set client_id = v_copy
    where client_id = v_ref.client_id and company_id = v_ref.company_id;

    update public.booking_hold set client_id = v_copy
    where client_id = v_ref.client_id and company_id = v_ref.company_id;

    update public.referral_code set referrer_client_id = v_copy
    where referrer_client_id = v_ref.client_id and company_id = v_ref.company_id;

    update public.referral_redemption set referred_client_id = v_copy
    where referred_client_id = v_ref.client_id and company_id = v_ref.company_id;

    update public.referral_redemption set referrer_client_id = v_copy
    where referrer_client_id = v_ref.client_id and company_id = v_ref.company_id;

    update public.client_location cl set client_id = v_copy
    where cl.client_id = v_ref.client_id
      and cl.location_id in (select l.id from public.location l where l.company_id = v_ref.company_id);
  end loop;
end
$$;

drop table client_home;
drop table client_ref;

-- Rows no salon has ever used.
delete from public.client c
where c.company_id is null
  and not exists (select 1 from public.appointment a where a.client_id = c.id)
  and not exists (select 1 from public."order" o where o.client_id = c.id)
  and not exists (select 1 from public.client_notes n where n.client_id = c.id)
  and not exists (select 1 from public.booking_hold h where h.client_id = c.id)
  and not exists (select 1 from public.referral_code rc where rc.referrer_client_id = c.id)
  and not exists (
    select 1 from public.referral_redemption rr
    where rr.referred_client_id = c.id or rr.referrer_client_id = c.id
  );

-- Approved duplicates within one salon: the first id keeps the history.
do $$
declare
  v_pair record;
  v_keep public.client;
  v_drop public.client;
begin
  for v_pair in
    select * from (values
      ('5a636609-5d1b-4f14-9342-54cf3fcc56d9'::uuid, 'debdcde8-3b27-446b-83d4-1e94bebd4dff'::uuid),
      ('110c811c-9da2-4283-be5a-11e6cb4bfdba'::uuid, '840f5573-1620-4b2e-bcb7-43e517b51f9b'::uuid),
      ('a6fea84f-80d5-40f2-a7c0-da6663dd55a9'::uuid, 'fdbbd3a6-7edd-4acf-aa95-a98cc2f73c1a'::uuid),
      ('1cf206e5-89f2-48d9-bbe8-974ae78b0ee7'::uuid, '18074509-7c0d-48ef-a145-7c724ffeb546'::uuid),
      ('afdf43d9-ccb0-4647-8f65-948abc0e1fda'::uuid, 'f672011a-2038-4f14-a0d1-bb390ccd71ee'::uuid),
      ('7646ffe1-268c-4b9d-a733-99ee65ab5d94'::uuid, '99c6a37c-de05-4b8b-97ae-57f2a1d5af3e'::uuid),
      ('a7d36159-de3e-48a6-b167-cee65bc26489'::uuid, 'd6eb05ca-6401-44cf-9e52-a6a94e999a61'::uuid),
      ('be96ba6a-ba83-4752-ab05-593fcd3a78c6'::uuid, 'dacb0cf3-68e2-4c6b-824d-46a2076d4581'::uuid),
      ('bcdb2a29-a25e-4911-bb52-12b4a09cfd46'::uuid, '67ce760a-572e-468d-b97a-0392c8fe54d0'::uuid)
    ) as pair(keep_id, drop_id)
  loop
    select * into v_keep from public.client where id = v_pair.keep_id;
    select * into v_drop from public.client where id = v_pair.drop_id;
    continue when v_keep.id is null or v_drop.id is null;
    if v_keep.company_id is distinct from v_drop.company_id then
      raise notice 'not merging % and %: different salons', v_keep.id, v_drop.id;
      continue;
    end if;

    update public.client
    set first_name = coalesce(nullif(btrim(v_keep.first_name), ''), v_drop.first_name),
        last_name = coalesce(nullif(btrim(v_keep.last_name), ''), v_drop.last_name),
        phone = coalesce(nullif(btrim(v_keep.phone), ''), v_drop.phone),
        email = coalesce(v_keep.email, v_drop.email),
        user_id = coalesce(v_keep.user_id, v_drop.user_id),
        created_at = least(v_keep.created_at, v_drop.created_at),
        updated_at = now()
    where id = v_keep.id;

    -- Those visits keep the name they were booked under.
    update public.appointment
    set booked_contact = nullif(jsonb_strip_nulls(jsonb_build_object(
          'first_name', nullif(btrim(v_drop.first_name), ''),
          'last_name', nullif(btrim(v_drop.last_name), ''),
          'email', v_drop.email,
          'phone', nullif(btrim(v_drop.phone), '')
        )), '{}'::jsonb)
    where client_id = v_drop.id and booked_contact is null;

    update public.appointment set client_id = v_keep.id where client_id = v_drop.id;
    update public."order" set client_id = v_keep.id where client_id = v_drop.id;
    update public.client_notes set client_id = v_keep.id where client_id = v_drop.id;
    update public.booking_hold set client_id = v_keep.id where client_id = v_drop.id;
    update public.referral_code set referrer_client_id = v_keep.id where referrer_client_id = v_drop.id;
    update public.referral_redemption set referred_client_id = v_keep.id where referred_client_id = v_drop.id;
    update public.referral_redemption set referrer_client_id = v_keep.id where referrer_client_id = v_drop.id;
    insert into public.client_location (client_id, location_id, created_at)
    select v_keep.id, cl.location_id, cl.created_at
    from public.client_location cl
    where cl.client_id = v_drop.id
    on conflict (client_id, location_id) do nothing;

    delete from public.client where id = v_drop.id;
  end loop;
end
$$;

update public.client c
set user_id = u.id
from auth.users u
where c.user_id is null
  and c.email is not null
  and lower(u.email) = c.email
  and u.email_confirmed_at is not null;

alter table public.appointment enable trigger appointment_update_email;
alter table public.appointment enable trigger appointment_update_sync_timetree_cancel;
alter table public.appointment enable trigger appointment_update_sync_timetree_update;

alter table public.client alter column company_id set not null;
create unique index client_company_email_key on public.client (company_id, lower(email)) where email is not null;
create index client_company_id_idx on public.client (company_id);


-- Writes to client: emails are stored lowercase, the salon cannot change, and
-- the row is linked to the marketplace login with the same verified email.
-- Older salon apps insert without company_id; a user with exactly one salon
-- gets that salon filled in.
create or replace function private.client_prepare()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public', 'pg_temp'
as $$
declare
  v_company_ids uuid[];
begin
  new.email := nullif(lower(btrim(new.email)), '');

  if tg_op = 'INSERT' then
    if new.company_id is null and auth.uid() is not null then
      select array_agg(ids.id) into v_company_ids
      from private.company_ids_for_user() as ids(id);
      if cardinality(v_company_ids) = 1 then
        new.company_id := v_company_ids[1];
      else
        raise exception 'client.company_id is required' using errcode = '23502';
      end if;
    end if;
  elsif new.company_id is distinct from old.company_id then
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

-- Sorts after client_guard_user_id, so the guard only sees what the caller wrote.
create trigger client_prepare
before insert or update on public.client
for each row execute function private.client_prepare();

create or replace function private.client_location_same_company()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public', 'pg_temp'
as $$
begin
  if not exists (
    select 1
    from public.client c
    join public.location l on l.company_id = c.company_id
    where c.id = new.client_id and l.id = new.location_id
  ) then
    raise exception 'client and location belong to different salons' using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger client_location_same_company
before insert or update on public.client_location
for each row execute function private.client_location_same_company();

create or replace function private.verify_client_company()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public', 'pg_temp'
as $$
begin
  if new.client_id is not null
     and new.company_id is not null
     and not exists (
       select 1 from public.client c
       where c.id = new.client_id and c.company_id = new.company_id
     ) then
    raise exception 'client belongs to a different salon' using errcode = '23514';
  end if;
  return new;
end
$$;

-- Named to sort after sync_company_id_from_location, which fills company_id.
create trigger verify_client_company
before insert or update of client_id, company_id, location_id on public.appointment
for each row execute function private.verify_client_company();

create trigger verify_client_company
before insert or update of client_id, company_id, location_id on public."order"
for each row execute function private.verify_client_company();


drop policy "client select (membership)" on public.client;
drop policy "client insert (membership)" on public.client;
drop policy "client update (permission)" on public.client;
drop policy "client delete (permission)" on public.client;

create policy "client select (membership)" on public.client
for select to authenticated
using (company_id in (select private.company_ids_for_user()));

create policy "client insert (permission)" on public.client
for insert to authenticated
with check (private.has_permission_for_company('clients:manage', company_id));

create policy "client update (permission)" on public.client
for update to authenticated
using (private.has_permission_for_company('clients:manage', company_id))
with check (private.has_permission_for_company('clients:manage', company_id));

create policy "client delete (permission)" on public.client
for delete to authenticated
using (private.has_permission_for_company('clients:manage', company_id));

revoke all on public.client, public.client_location from anon;


-- Find the salon's client by email or create it. Never changes an existing row.
create or replace function private.find_or_create_client(
  p_company_id uuid,
  p_email text,
  p_first_name text,
  p_last_name text,
  p_phone text,
  out client_id uuid,
  out created boolean
)
language plpgsql
set search_path to 'public', 'pg_temp'
as $$
declare
  v_email text := nullif(lower(btrim(p_email)), '');
begin
  created := false;
  if p_company_id is null or v_email is null then
    raise exception 'company and email are required';
  end if;

  select c.id into client_id
  from public.client c
  where c.company_id = p_company_id and lower(c.email) = v_email;
  if client_id is not null then
    return;
  end if;

  insert into public.client (company_id, email, first_name, last_name, phone, updated_at)
  values (
    p_company_id,
    v_email,
    nullif(btrim(p_first_name), ''),
    nullif(btrim(p_last_name), ''),
    nullif(btrim(p_phone), ''),
    now()
  )
  on conflict (company_id, lower(email)) where email is not null do nothing
  returning id into client_id;

  if client_id is not null then
    created := true;
    return;
  end if;

  -- Another booking created the row between the select and the insert.
  select c.id into client_id
  from public.client c
  where c.company_id = p_company_id and lower(c.email) = v_email;
end
$$;

revoke all on function private.find_or_create_client(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function private.find_or_create_client(uuid, text, text, text, text) to service_role;

create or replace function private.booked_contact(
  p_first_name text,
  p_last_name text,
  p_email text,
  p_phone text
) returns jsonb
language sql
immutable
as $$
  select nullif(jsonb_strip_nulls(jsonb_build_object(
    'first_name', nullif(btrim(p_first_name), ''),
    'last_name', nullif(btrim(p_last_name), ''),
    'email', nullif(btrim(p_email), ''),
    'phone', nullif(btrim(p_phone), '')
  )), '{}'::jsonb)
$$;

drop function public.create_appointment(uuid, uuid, uuid, numeric, text, integer, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, text, jsonb, uuid);

CREATE FUNCTION public.create_appointment(p_company_id uuid, p_staff_id uuid, p_client_id uuid, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb DEFAULT '[]'::jsonb, p_location_id uuid DEFAULT NULL::uuid, p_booked_contact jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_appointment_id uuid;
  v_header_staff_id uuid;
  v_cursor timestamptz;
  v_end timestamptz;
  v_segment jsonb;
  v_sequence integer := 0;
  v_service_id uuid;
  v_variant_id uuid;
  v_segment_staff_id uuid;
  v_segment_id uuid;
  v_seg_start timestamptz;
  v_variant record;
  v_phase record;
  v_phase_start timestamptz;
  v_phase_end timestamptz;
  v_has_phases boolean;
  v_price numeric;
  v_price_net numeric;
  v_total_price numeric := 0;
  v_seg_client_end timestamptz;
  v_client_end timestamptz;
  v_client_minutes integer := 0;
  v_phase_allow_overlap boolean;
  v_tz text := 'Europe/Brussels';
  v_location_id uuid;
begin
  -- p_price is ignored: the header price is repriced server-side below.
  if p_location_id is not null
     and not exists (
       select 1
       from public.location loc
       where loc.id = p_location_id
         and loc.company_id = p_company_id
         and loc.is_active
     )
  then
    return jsonb_build_object('error', 'INVALID_LOCATION');
  end if;

  select coalesce(
    (select loc.timezone from public.location loc where loc.id = p_location_id),
    (select loc.timezone from public.location loc where loc.company_id = p_company_id and loc.is_primary),
    'Europe/Brussels'
  ) into v_tz;

  if p_segments is null or jsonb_typeof(p_segments) <> 'array' or jsonb_array_length(p_segments) = 0 then
    return jsonb_build_object('error', 'NO_SEGMENTS');
  end if;

  if p_client_id is null or not exists (
    select 1 from public.client c
    where c.id = p_client_id and c.company_id = p_company_id
  ) then
    return jsonb_build_object('error', 'INVALID_CLIENT');
  end if;

  v_segment := p_segments -> 0;
  v_header_staff_id := coalesce(
    nullif(v_segment->>'staff_id', '')::uuid,
    p_staff_id
  );
  v_cursor := p_start;
  v_client_end := p_start;

  insert into public.appointment (
    company_id, staff_id, client_id,
    price, notes,
    "start", "end", image_path,
    allow_overlap,
    location_id
  ) values (
    p_company_id,
    v_header_staff_id,
    p_client_id,
    p_price,
    p_notes,
    p_start at time zone v_tz,
    p_end at time zone v_tz,
    p_image_path,
    true,
    p_location_id
  )
  returning id into v_appointment_id;

  select a.location_id
    into v_location_id
  from public.appointment a
  where a.id = v_appointment_id;

  insert into public.client_location (client_id, location_id)
  select p_client_id, a.location_id
  from public.appointment a
  where a.id = v_appointment_id
  on conflict (client_id, location_id) do nothing;

  for v_segment in select value from jsonb_array_elements(p_segments)
  loop
    v_variant_id := nullif(v_segment->>'service_variant_id', '')::uuid;
    v_service_id := nullif(v_segment->>'service_id', '')::uuid;
    v_segment_staff_id := coalesce(
      nullif(v_segment->>'staff_id', '')::uuid,
      p_staff_id
    );

    if v_variant_id is null or v_segment_staff_id is null then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_SEGMENT');
    end if;

    -- The variant must be bookable: active, not deleted, and its parent
    -- service active too. The variant is the source of truth for service_id
    -- and price; caller-supplied service_id is ignored.
    select sv.id, sv.service_id, sv.price, sv.price_net, sv.client_duration_minutes
      into v_variant
    from public.service_variant sv
    join public.service s on s.id = sv.service_id
    where sv.id = v_variant_id
      and sv.company_id = p_company_id
      and coalesce(sv.is_deleted, false) = false
      and coalesce(sv.is_active, false) = true
      and coalesce(s.is_deleted, false) = false
      and coalesce(s.is_active, false) = true;

    if v_variant.id is null then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_SERVICE_VARIANT');
    end if;

    v_service_id := v_variant.service_id;

    if not exists (
      select 1
      from public.staff st
      where st.id = v_segment_staff_id
        and st.company_id = p_company_id
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_STAFF');
    end if;

    -- Qualification is per-location (staff_service.location_id NOT NULL);
    -- when the booking has no location yet, any-location qualification counts.
    if not exists (
      select 1
      from public.staff_service ss
      where ss.staff_id = v_segment_staff_id
        and ss.service_id = v_service_id
        and ss.company_id = p_company_id
        and (p_location_id is null or ss.location_id = p_location_id)
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'STAFF_NOT_QUALIFIED');
    end if;

    if p_location_id is not null and not exists (
      select 1
      from public.location_service ls
      where ls.location_id = p_location_id
        and ls.service_id = v_service_id
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'SERVICE_NOT_AT_LOCATION');
    end if;

    v_price := v_variant.price;
    v_price_net := v_variant.price_net;
    v_total_price := v_total_price + coalesce(v_variant.price, 0);
    v_seg_start := v_cursor;
    v_seg_client_end := v_cursor;

    select exists (
      select 1 from public.service_variant_phase p
      where p.service_variant_id = v_variant_id
    ) into v_has_phases;

    insert into public.appointment_segment (
      company_id, appointment_id, service_id, service_variant_id, staff_id,
      sequence, starts_at, ends_at, price, price_net, allow_overlap,
      location_id
    ) values (
      p_company_id, v_appointment_id, v_service_id, v_variant_id, v_segment_staff_id,
      v_sequence, v_seg_start, v_seg_start + interval '1 minute', v_price, v_price_net, false,
      p_location_id
    )
    returning id into v_segment_id;

    if v_has_phases then
      for v_phase in
        select sequence, phase_type, duration_minutes
        from public.service_variant_phase p
        where p.service_variant_id = v_variant_id
        order by sequence
      loop
        v_phase_start := v_cursor;
        v_phase_end := v_cursor + make_interval(mins => v_phase.duration_minutes::integer);
        v_phase_allow_overlap := (v_phase.phase_type = 'free');

        if v_phase.phase_type in ('busy', 'buffer') then
          if not public.staff_is_on_schedule(p_company_id, v_segment_staff_id, v_phase_start, v_phase_end, v_location_id) then
            delete from public.appointment where id = v_appointment_id;
            return jsonb_build_object('error', 'NOT_AVAILABLE');
          end if;
        end if;

        insert into public.appointment_segment_phase (
          company_id, appointment_segment_id, staff_id,
          sequence, phase_type, starts_at, ends_at, allow_overlap,
          location_id
        ) values (
          p_company_id, v_segment_id, v_segment_staff_id,
          v_phase.sequence, v_phase.phase_type, v_phase_start, v_phase_end, v_phase_allow_overlap,
          p_location_id
        );

        if v_phase.phase_type in ('busy', 'free') then
          v_seg_client_end := v_phase_end;
          v_client_end := v_phase_end;
          v_client_minutes := v_client_minutes + v_phase.duration_minutes::integer;
        end if;

        v_cursor := v_phase_end;
      end loop;
    else
      v_phase_start := v_cursor;
      v_phase_end := v_cursor + make_interval(mins => coalesce(v_variant.client_duration_minutes, 0)::integer);
      if v_phase_end <= v_phase_start then
        delete from public.appointment where id = v_appointment_id;
        return jsonb_build_object('error', 'INVALID_SERVICE_VARIANT');
      end if;
      if not public.staff_is_on_schedule(p_company_id, v_segment_staff_id, v_phase_start, v_phase_end, v_location_id) then
        delete from public.appointment where id = v_appointment_id;
        return jsonb_build_object('error', 'NOT_AVAILABLE');
      end if;
      insert into public.appointment_segment_phase (
        company_id, appointment_segment_id, staff_id,
        sequence, phase_type, starts_at, ends_at, allow_overlap,
        location_id
      ) values (
        p_company_id, v_segment_id, v_segment_staff_id,
        0, 'busy', v_phase_start, v_phase_end, false,
        p_location_id
      );
      v_seg_client_end := v_phase_end;
      v_client_end := v_phase_end;
      v_client_minutes := v_client_minutes + coalesce(v_variant.client_duration_minutes, 0)::integer;
      v_cursor := v_phase_end;
    end if;

    update public.appointment_segment
    set ends_at = v_seg_client_end
    where id = v_segment_id;

    v_sequence := v_sequence + 1;
  end loop;

  v_end := v_client_end;

  -- Server-side reprice: the header price is the sum of catalog prices, not
  -- the caller-supplied p_price.
  update public.appointment
  set
    "end" = v_end at time zone v_tz,
    price = v_total_price,
    booked_contact = p_booked_contact
  where id = v_appointment_id;

  return jsonb_build_object('success', true, 'id', v_appointment_id);

exception
  when exclusion_violation then
    return jsonb_build_object('error', 'CONFLICT_DETECTED');
  when unique_violation then
    return jsonb_build_object('error', 'CONFLICT_DETECTED');
  when serialization_failure then
    return jsonb_build_object('error', 'CONCURRENCY_RETRY');
  when others then
    return jsonb_build_object('error', 'INTERNAL');
end;
$function$;

revoke all on function public.create_appointment(uuid, uuid, uuid, numeric, text, integer, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, text, jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.create_appointment(uuid, uuid, uuid, numeric, text, integer, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, text, jsonb, uuid, jsonb) to service_role;

create or replace function public.create_appointment_with_referral(p_company_id uuid, p_staff_id uuid, p_email text, p_first_name text, p_last_name text, p_phone text, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb, p_referral_code text default null::text, p_location_id uuid default null::uuid)
 returns jsonb
 language plpgsql
 set search_path to 'public', 'private', 'pg_temp'
as $function$
declare
  v_client_id uuid;
  v_client_was_created boolean := false;
  v_booking jsonb;
  v_appointment_id uuid;
  v_referral_code_id uuid;
  v_referrer_client_id uuid;
  v_existing_link boolean;
  v_link_location_id uuid;
begin
  -- p_price is ignored downstream: create_appointment reprices server-side.
  if p_referral_code is not null and btrim(p_referral_code) = '' then
    p_referral_code := null;
  end if;

  if nullif(btrim(p_email), '') is null then
    return jsonb_build_object('error', 'EMAIL_REQUIRED');
  end if;

  select f.client_id, f.created
    into v_client_id, v_client_was_created
  from private.find_or_create_client(p_company_id, p_email, p_first_name, p_last_name, p_phone) f;

  select exists (
    select 1
    from public.client_location cl
    join public.location loc on loc.id = cl.location_id
    where cl.client_id = v_client_id
      and loc.company_id = p_company_id
  ) into v_existing_link;

  if p_referral_code is not null then
    select rc.id, rc.referrer_client_id
      into v_referral_code_id, v_referrer_client_id
    from public.referral_code rc
    where rc.company_id = p_company_id and rc.code = p_referral_code;

    if v_referral_code_id is null then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_INVALID');
    end if;

    if exists (select 1 from public.referral_code rc where rc.id = v_referral_code_id and rc.is_active = false) then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_INACTIVE');
    end if;

    if exists (select 1 from public.referral_code rc where rc.id = v_referral_code_id and rc.expires_at is not null and rc.expires_at <= now()) then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_EXPIRED');
    end if;

    if v_existing_link then
      if v_client_was_created then delete from public.client where id = v_client_id; end if;
      return jsonb_build_object('error', 'REFERRAL_NOT_NEW_CLIENT');
    end if;
  end if;

  v_booking := public.create_appointment(
    p_company_id := p_company_id,
    p_staff_id := p_staff_id,
    p_client_id := v_client_id,
    p_price := p_price,
    p_notes := p_notes,
    p_duration_in_minutes := p_duration_in_minutes,
    p_start := p_start,
    p_end := p_end,
    p_actual_start := p_actual_start,
    p_actual_end := p_actual_end,
    p_image_path := p_image_path,
    p_segments := p_segments,
    p_location_id := p_location_id,
    p_booked_contact := private.booked_contact(p_first_name, p_last_name, p_email, p_phone)
  );

  if (v_booking ? 'error') then
    if v_client_was_created then delete from public.client where id = v_client_id; end if;
    return v_booking;
  end if;

  v_appointment_id := (v_booking->>'id')::uuid;

  if v_appointment_id is null then
    if v_client_was_created then delete from public.client where id = v_client_id; end if;
    return jsonb_build_object('error', 'BOOKING_FAILED');
  end if;

  if p_referral_code is not null then
    begin
      insert into public.referral_redemption (
        company_id, referral_code_id, referrer_client_id, referred_client_id, appointment_id
      ) values (
        p_company_id, v_referral_code_id, v_referrer_client_id, v_client_id, v_appointment_id
      );
    exception
      when unique_violation then
        if v_client_was_created then delete from public.client where id = v_client_id; end if;
        return jsonb_build_object('error', 'REFERRAL_REDEMPTION_CONFLICT');
    end;
  end if;

  if not v_existing_link then
    v_link_location_id := coalesce(
      p_location_id,
      (
        select loc.id
        from public.location loc
        where loc.company_id = p_company_id
          and loc.is_primary
      )
    );

    if v_link_location_id is not null then
      insert into public.client_location (client_id, location_id)
      values (v_client_id, v_link_location_id)
      on conflict (client_id, location_id) do nothing;
    end if;
  end if;

  return jsonb_build_object('success', true, 'id', v_appointment_id, 'client_id', v_client_id);

exception
  when serialization_failure then
    return jsonb_build_object('error', 'CONCURRENCY_RETRY');
  when others then
    return jsonb_build_object('error', 'INTERNAL');
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_appointment_staff(p_company_id uuid, p_staff_id uuid, p_client_id uuid, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb, p_staff_notes text DEFAULT NULL::text, p_email text DEFAULT NULL::text, p_first_name text DEFAULT NULL::text, p_last_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_location_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_appointment_id uuid;
  v_client_id uuid;
  v_header_staff_id uuid;
  v_cursor timestamptz;
  v_end timestamptz;
  v_segment jsonb;
  v_sequence integer := 0;
  v_service_id uuid;
  v_variant_id uuid;
  v_segment_staff_id uuid;
  v_segment_id uuid;
  v_seg_start timestamptz;
  v_variant record;
  v_phase record;
  v_phase_start timestamptz;
  v_phase_end timestamptz;
  v_has_phases boolean;
  v_price numeric;
  v_price_net numeric;
  v_total_price numeric := 0;
  v_seg_client_end timestamptz;
  v_client_end timestamptz;
  v_client_minutes integer := 0;
  v_tz text := 'Europe/Brussels';
  v_start_naive timestamp;
  v_booked_contact jsonb;
begin
  -- p_price is ignored: the header price is repriced server-side below.
  -- Authenticated/anon (PostgREST) must have a membership on p_company_id.
  -- service_role / edge supabaseAdmin / direct SQL skip this.
  if auth.role() in ('authenticated', 'anon') then
    if p_company_id is null
       or not (
         p_company_id in (select private.company_ids_for_user())
       )
    then
      return jsonb_build_object('error', 'UNAUTHORIZED');
    end if;
  end if;

  if p_location_id is not null
     and not exists (
       select 1
       from public.location loc
       where loc.id = p_location_id
         and loc.company_id = p_company_id
     )
  then
    return jsonb_build_object('error', 'INVALID_LOCATION');
  end if;

  select coalesce(
    (select loc.timezone from public.location loc where loc.id = p_location_id),
    (select loc.timezone from public.location loc where loc.company_id = p_company_id and loc.is_primary),
    'Europe/Brussels'
  ) into v_tz;

  if p_segments is null or jsonb_typeof(p_segments) <> 'array' or jsonb_array_length(p_segments) = 0 then
    return jsonb_build_object('error', 'NO_SEGMENTS');
  end if;

  v_booked_contact := private.booked_contact(p_first_name, p_last_name, p_email, p_phone);

  -- The salon's own client row is used as is; what staff typed is kept on
  -- the visit (booked_contact).
  if p_client_id is not null then
    select c.id
      into v_client_id
    from public.client c
    where c.id = p_client_id
      and c.company_id = p_company_id;

    if v_client_id is null then
      return jsonb_build_object('error', 'INVALID_CLIENT');
    end if;

  elsif p_email is not null and btrim(p_email) <> '' then
    select f.client_id
      into v_client_id
    from private.find_or_create_client(p_company_id, p_email, p_first_name, p_last_name, p_phone) f;

    if v_client_id is null then
      return jsonb_build_object('error', 'CLIENT_RESOLVE_FAILED');
    end if;

  else
    insert into public.client (company_id, email, first_name, last_name, phone, updated_at)
    values (
      p_company_id,
      null,
      coalesce(nullif(btrim(p_first_name), ''), 'Walk-in'),
      coalesce(nullif(btrim(p_last_name), ''), 'Client'),
      nullif(btrim(p_phone), ''),
      now()
    )
    returning id into v_client_id;
  end if;
  v_segment := p_segments -> 0;
  v_header_staff_id := coalesce(
    nullif(v_segment->>'staff_id', '')::uuid,
    p_staff_id
  );
  -- typed clock face of incoming ISO/fake-Z; segments use absolute occupancy
  v_start_naive := p_start at time zone 'UTC';
  v_cursor := timezone(v_tz, v_start_naive);
  v_client_end := v_cursor;

  insert into public.appointment (
    company_id, staff_id, client_id,
    price, notes, staff_notes,
    "start", "end", image_path,
    allow_overlap,
    location_id,
    booked_contact
  ) values (
    p_company_id,
    v_header_staff_id,
    v_client_id,
    p_price,
    p_notes,
    p_staff_notes,
    p_start at time zone 'UTC',
    p_end   at time zone 'UTC',
    p_image_path,
    true,
    p_location_id,
    v_booked_contact
  )
  returning id into v_appointment_id;

  insert into public.client_location (client_id, location_id)
  select v_client_id, a.location_id
  from public.appointment a
  where a.id = v_appointment_id
  on conflict (client_id, location_id) do nothing;

  for v_segment in select value from jsonb_array_elements(p_segments)
  loop
    v_variant_id := nullif(v_segment->>'service_variant_id', '')::uuid;
    v_service_id := nullif(v_segment->>'service_id', '')::uuid;
    v_segment_staff_id := coalesce(
      nullif(v_segment->>'staff_id', '')::uuid,
      p_staff_id
    );

    if v_variant_id is null or v_segment_staff_id is null then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_SEGMENT');
    end if;

    -- Same trust rules as public booking: variant must be bookable and is
    -- the source of truth for service_id and price.
    select sv.id, sv.service_id, sv.price, sv.price_net, sv.client_duration_minutes
      into v_variant
    from public.service_variant sv
    join public.service s on s.id = sv.service_id
    where sv.id = v_variant_id
      and sv.company_id = p_company_id
      and coalesce(sv.is_deleted, false) = false
      and coalesce(sv.is_active, false) = true
      and coalesce(s.is_deleted, false) = false
      and coalesce(s.is_active, false) = true;

    if v_variant.id is null then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_SERVICE_VARIANT');
    end if;

    v_service_id := v_variant.service_id;

    if not exists (
      select 1
      from public.staff st
      where st.id = v_segment_staff_id
        and st.company_id = p_company_id
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'INVALID_STAFF');
    end if;

    if not exists (
      select 1
      from public.staff_service ss
      where ss.staff_id = v_segment_staff_id
        and ss.service_id = v_service_id
        and ss.company_id = p_company_id
        and (p_location_id is null or ss.location_id = p_location_id)
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'STAFF_NOT_QUALIFIED');
    end if;

    if p_location_id is not null and not exists (
      select 1
      from public.location_service ls
      where ls.location_id = p_location_id
        and ls.service_id = v_service_id
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'SERVICE_NOT_AT_LOCATION');
    end if;

    v_price := v_variant.price;
    v_price_net := v_variant.price_net;
    v_total_price := v_total_price + coalesce(v_variant.price, 0);
    v_seg_start := v_cursor;
    v_seg_client_end := v_cursor;

    select exists (
      select 1 from public.service_variant_phase p
      where p.service_variant_id = v_variant_id
    ) into v_has_phases;

    insert into public.appointment_segment (
      company_id, appointment_id, service_id, service_variant_id, staff_id,
      sequence, starts_at, ends_at, price, price_net, allow_overlap,
      location_id
    ) values (
      p_company_id, v_appointment_id, v_service_id, v_variant_id, v_segment_staff_id,
      v_sequence, v_seg_start, v_seg_start + interval '1 minute', v_price, v_price_net, true,
      p_location_id
    )
    returning id into v_segment_id;

    if v_has_phases then
      for v_phase in
        select sequence, phase_type, duration_minutes
        from public.service_variant_phase p
        where p.service_variant_id = v_variant_id
        order by sequence
      loop
        v_phase_start := v_cursor;
        v_phase_end := v_cursor + make_interval(mins => v_phase.duration_minutes::integer);

        insert into public.appointment_segment_phase (
          company_id, appointment_segment_id, staff_id,
          sequence, phase_type, starts_at, ends_at, allow_overlap,
          location_id
        ) values (
          p_company_id, v_segment_id, v_segment_staff_id,
          v_phase.sequence, v_phase.phase_type, v_phase_start, v_phase_end, true,
          p_location_id
        );

        if v_phase.phase_type in ('busy', 'free') then
          v_seg_client_end := v_phase_end;
          v_client_end := v_phase_end;
          v_client_minutes := v_client_minutes + v_phase.duration_minutes::integer;
        end if;

        v_cursor := v_phase_end;
      end loop;
    else
      v_phase_start := v_cursor;
      v_phase_end := v_cursor + make_interval(mins => coalesce(v_variant.client_duration_minutes, 0)::integer);
      if v_phase_end <= v_phase_start then
        delete from public.appointment where id = v_appointment_id;
        return jsonb_build_object('error', 'INVALID_SERVICE_VARIANT');
      end if;
      insert into public.appointment_segment_phase (
        company_id, appointment_segment_id, staff_id,
        sequence, phase_type, starts_at, ends_at, allow_overlap,
        location_id
      ) values (
        p_company_id, v_segment_id, v_segment_staff_id,
        0, 'busy', v_phase_start, v_phase_end, true,
        p_location_id
      );
      v_seg_client_end := v_phase_end;
      v_client_end := v_phase_end;
      v_client_minutes := v_client_minutes + coalesce(v_variant.client_duration_minutes, 0)::integer;
      v_cursor := v_phase_end;
    end if;

    update public.appointment_segment
    set ends_at = v_seg_client_end
    where id = v_segment_id;

    v_sequence := v_sequence + 1;
  end loop;

  v_end := v_client_end;

  -- Server-side reprice (see create_appointment).
  update public.appointment
  set
    "end" = v_end at time zone v_tz,
    price = v_total_price
  where id = v_appointment_id;

  return jsonb_build_object(
    'success', true,
    'id', v_appointment_id,
    'client_id', v_client_id
  );

exception
  when exclusion_violation then
    return jsonb_build_object('error', 'CONFLICT_DETECTED');
  when unique_violation then
    return jsonb_build_object('error', 'CONFLICT_DETECTED');
  when serialization_failure then
    return jsonb_build_object('error', 'CONCURRENCY_RETRY');
  when others then
    return jsonb_build_object('error', 'INTERNAL');
end;
$function$;

create or replace function public.staff_update_appointment(
  p_appointment_id uuid,
  p_start timestamp without time zone,
  p_segments jsonb,
  p_client_id uuid default null,
  p_client_email text default null,
  p_notes text default null,
  p_staff_notes text default null,
  p_staff_image_path text default null,
  p_location_id uuid default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_appt record;
  v_location_id uuid;
  v_company_id uuid;
  v_tz text;
  v_count integer;
  v_item record;
  v_variant_id uuid;
  v_staff_id uuid;
  v_variant record;
  v_existing record;
  v_changed boolean;
  v_plan jsonb := '[]'::jsonb;
  v_step jsonb;
  v_cursor timestamptz;
  v_segment_id uuid;
  v_seg_start timestamptz;
  v_phase record;
  v_phase_end timestamptz;
  v_visible_start timestamptz;
  v_visible_end timestamptz;
  v_total_price numeric := 0;
  v_client_minutes numeric;
  v_busy_minutes numeric;
  v_constraint text;
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'UNAUTHENTICATED');
  end if;
  if p_appointment_id is null or p_start is null then
    return jsonb_build_object('error', 'MISSING');
  end if;
  if p_segments is null or jsonb_typeof(p_segments) <> 'array' or jsonb_array_length(p_segments) = 0 then
    return jsonb_build_object('error', 'NO_SEGMENTS');
  end if;

  select a.id, a.location_id, a.company_id
  into v_appt
  from public.appointment a
  where a.id = p_appointment_id
  for update;

  if v_appt.id is null then
    return jsonb_build_object('error', 'NOT_FOUND');
  end if;

  v_location_id := coalesce(p_location_id, v_appt.location_id);

  if not exists (
    select 1 from public.my_location_ids() as allowed(id) where allowed.id = v_appt.location_id
  ) or public.has_permission('calendar:manage', v_appt.location_id) is not true then
    return jsonb_build_object('error', 'FORBIDDEN');
  end if;

  if p_client_id is not null and not exists (
    select 1 from public.client c
    where c.id = p_client_id and c.company_id = v_appt.company_id
  ) then
    return jsonb_build_object('error', 'INVALID_CLIENT');
  end if;

  if v_location_id <> v_appt.location_id then
    if not exists (
      select 1 from public.location loc
      where loc.id = v_location_id and loc.company_id = v_appt.company_id
    ) then
      return jsonb_build_object('error', 'INVALID_LOCATION');
    end if;
    if not exists (
      select 1 from public.my_location_ids() as allowed(id) where allowed.id = v_location_id
    ) or public.has_permission('calendar:manage', v_location_id) is not true then
      return jsonb_build_object('error', 'FORBIDDEN');
    end if;
  end if;

  select loc.company_id, loc.timezone
  into v_company_id, v_tz
  from public.location loc
  where loc.id = v_location_id;

  v_count := jsonb_array_length(p_segments);

  -- Validate every segment before writing anything. Services and staff that
  -- are unchanged at their position skip the active/qualified checks, so an
  -- old visit with a retired service can still be edited.
  for v_item in
    select value, (ordinality - 1)::integer as seq
    from jsonb_array_elements(p_segments) with ordinality
  loop
    v_variant_id := nullif(v_item.value->>'service_variant_id', '')::uuid;
    v_staff_id := nullif(v_item.value->>'staff_id', '')::uuid;

    if v_variant_id is null or v_staff_id is null then
      return jsonb_build_object('error', 'INVALID_SEGMENT');
    end if;

    select s.service_variant_id, s.staff_id
    into v_existing
    from public.appointment_segment s
    where s.appointment_id = p_appointment_id and s.sequence = v_item.seq;

    v_changed := v_existing.service_variant_id is distinct from v_variant_id
      or v_existing.staff_id is distinct from v_staff_id
      or v_location_id <> v_appt.location_id;

    select sv.id, sv.service_id, sv.price, sv.price_net,
           sv.client_duration_minutes, sv.staff_duration_minutes,
           coalesce(sv.is_deleted, false) = false
             and coalesce(sv.is_active, false) = true
             and coalesce(s.is_deleted, false) = false
             and coalesce(s.is_active, false) = true as bookable
    into v_variant
    from public.service_variant sv
    join public.service s on s.id = sv.service_id
    where sv.id = v_variant_id
      and sv.company_id = v_company_id;

    if v_variant.id is null
       or (not v_variant.bookable and v_existing.service_variant_id is distinct from v_variant_id) then
      return jsonb_build_object('error', 'INVALID_SERVICE_VARIANT');
    end if;

    if not exists (
      select 1 from public.staff st
      where st.id = v_staff_id and st.company_id = v_company_id
    ) then
      return jsonb_build_object('error', 'INVALID_STAFF');
    end if;

    if v_changed then
      if not exists (
        select 1 from public.staff_service ss
        where ss.staff_id = v_staff_id
          and ss.service_id = v_variant.service_id
          and ss.location_id = v_location_id
      ) then
        return jsonb_build_object('error', 'STAFF_NOT_QUALIFIED');
      end if;
      if not exists (
        select 1 from public.location_service ls
        where ls.location_id = v_location_id and ls.service_id = v_variant.service_id
      ) then
        return jsonb_build_object('error', 'SERVICE_NOT_AT_LOCATION');
      end if;
    end if;

    v_plan := v_plan || jsonb_build_array(jsonb_build_object(
      'seq', v_item.seq,
      'variant_id', v_variant_id,
      'service_id', v_variant.service_id,
      'staff_id', v_staff_id,
      'price', v_variant.price,
      'price_net', v_variant.price_net,
      'client_minutes', v_variant.client_duration_minutes,
      'staff_minutes', v_variant.staff_duration_minutes
    ));
  end loop;

  begin
    -- Removed services go first. A segment that an order item points to
    -- cannot be deleted (order_item_appointment_segment_id_fkey).
    delete from public.appointment_segment
    where appointment_id = p_appointment_id and sequence >= v_count;

    delete from public.appointment_segment_phase
    where appointment_segment_id in (
      select s.id from public.appointment_segment s where s.appointment_id = p_appointment_id
    );

    v_cursor := p_start at time zone v_tz;

    for v_step in select value from jsonb_array_elements(v_plan)
    loop
      v_seg_start := v_cursor;

      -- Update in place by position so segment ids, and the order items
      -- linked to them, survive the edit.
      insert into public.appointment_segment as seg (
        company_id, location_id, appointment_id, service_id, service_variant_id, staff_id,
        sequence, starts_at, ends_at, price, price_net, allow_overlap
      ) values (
        v_company_id, v_location_id, p_appointment_id,
        (v_step->>'service_id')::uuid, (v_step->>'variant_id')::uuid, (v_step->>'staff_id')::uuid,
        (v_step->>'seq')::integer, v_seg_start, v_seg_start + interval '1 minute',
        (v_step->>'price')::numeric, (v_step->>'price_net')::numeric, true
      )
      on conflict (appointment_id, sequence) do update set
        location_id = excluded.location_id,
        service_id = excluded.service_id,
        service_variant_id = excluded.service_variant_id,
        staff_id = excluded.staff_id,
        starts_at = excluded.starts_at,
        ends_at = excluded.ends_at,
        price = excluded.price,
        price_net = excluded.price_net,
        allow_overlap = true,
        updated_at = now()
      returning seg.id into v_segment_id;

      for v_phase in
        select p.sequence, p.phase_type, greatest(p.duration_minutes, 1) as minutes
        from public.service_variant_phase p
        where p.service_variant_id = (v_step->>'variant_id')::uuid
        union all
        -- Variants without a phase recipe: busy for the staff time, free for
        -- the rest of the client time.
        select r.sequence, r.phase_type, r.minutes
        from (
          select greatest(coalesce((v_step->>'client_minutes')::numeric, 0), 1) as client_minutes,
                 (v_step->>'staff_minutes')::numeric as staff_minutes
        ) d
        cross join lateral (
          select case when d.staff_minutes > 0 then least(d.staff_minutes, d.client_minutes)
                      else d.client_minutes end as busy
        ) b
        cross join lateral (
          values (0, 'busy', b.busy), (1, 'free', d.client_minutes - b.busy)
        ) as r(sequence, phase_type, minutes)
        where r.minutes > 0
          and not exists (
            select 1 from public.service_variant_phase p
            where p.service_variant_id = (v_step->>'variant_id')::uuid
          )
        order by 1
      loop
        v_phase_end := v_cursor + make_interval(secs => v_phase.minutes * 60);

        insert into public.appointment_segment_phase (
          company_id, location_id, appointment_segment_id, staff_id,
          sequence, phase_type, starts_at, ends_at, allow_overlap
        ) values (
          v_company_id, v_location_id, v_segment_id, (v_step->>'staff_id')::uuid,
          v_phase.sequence, v_phase.phase_type, v_cursor, v_phase_end, true
        );

        if v_phase.phase_type in ('busy', 'free') then
          v_visible_start := coalesce(v_visible_start, v_cursor);
          v_visible_end := v_phase_end;
        end if;

        v_cursor := v_phase_end;
      end loop;

      update public.appointment_segment
      set ends_at = v_cursor
      where id = v_segment_id;

      v_total_price := v_total_price + coalesce((v_step->>'price')::numeric, 0);
    end loop;

    v_visible_start := coalesce(v_visible_start, p_start at time zone v_tz);
    v_visible_end := coalesce(v_visible_end, v_cursor);

    update public.appointment a
    set start = v_visible_start at time zone v_tz,
        "end" = v_visible_end at time zone v_tz,
        location_id = v_location_id,
        staff_id = (v_plan->0->>'staff_id')::uuid,
        client_id = coalesce(p_client_id, a.client_id),
        client_email = case
          when p_client_id is null then a.client_email
          else nullif(btrim(coalesce(p_client_email, '')), '')
        end,
        price = v_total_price,
        notes = p_notes,
        staff_notes = p_staff_notes,
        staff_image_path = p_staff_image_path,
        allow_overlap = true,
        is_canceled = false,
        status = 'scheduled',
        updated_at = now()
    where a.id = p_appointment_id;
  exception
    when foreign_key_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'order_item_appointment_segment_id_fkey' then
        return jsonb_build_object('error', 'SEGMENT_CHECKED_OUT');
      end if;
      raise;
    when exclusion_violation then
      return jsonb_build_object('error', 'SLOT_TAKEN');
  end;

  return jsonb_build_object(
    'id', p_appointment_id,
    'client_id', coalesce(p_client_id, (select a.client_id from public.appointment a where a.id = p_appointment_id)),
    'location_id', v_location_id,
    'start', to_char(v_visible_start at time zone v_tz, 'YYYY-MM-DD"T"HH24:MI:SS'),
    'end', to_char(v_visible_end at time zone v_tz, 'YYYY-MM-DD"T"HH24:MI:SS')
  );
end;
$$;


-- Links the marketplace login to the salon clients that use its verified
-- email. Name and phone stay on the login; salon rows are not edited and no
-- salon-less row is created. p_email and the profile arguments are kept for
-- older callers and ignored.
create or replace function public.marketplace_link_customer(p_user_id uuid, p_email text, p_first_name text, p_last_name text, p_phone text)
 returns table(client_count integer, appointment_count integer)
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_email text;
begin
  select nullif(lower(btrim(u.email)), '')
    into v_email
  from auth.users u
  where u.id = p_user_id
    and u.email_confirmed_at is not null;

  if v_email is null then
    raise exception 'a user with a verified email is required';
  end if;

  update public.client c
  set user_id = p_user_id,
      updated_at = now()
  where c.email = v_email
    and c.user_id is null;

  return query
  select
    (select count(*)::integer from public.client c where c.user_id = p_user_id),
    (
      select count(*)::integer
      from public.appointment a
      join public.client c on c.id = a.client_id
      where c.user_id = p_user_id
    );
end
$function$;

create or replace function public.search_clients(search_term text)
 returns table(id uuid, first_name text, last_name text, email text, rank real)
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
begin
  declare
    query tsquery;
  begin
    query := to_tsquery('simple', search_term || ':*');

    return query
    select
      c.id,
      c.first_name,
      c.last_name,
      c.email,
      ts_rank_cd(c.search_vector, query)::real as rank
    from client c
    where c.search_vector @@ query
      and c.company_id in (select private.company_ids_for_user())
    order by rank desc
    limit 50;
  end;
exception when others then
  return;
end;
$function$;

create or replace function public.search_clients_by_company(search_term text, p_company_id uuid default null::uuid)
 returns table(id uuid, first_name text, last_name text, email text, rank real)
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
begin
  declare
    query tsquery;
  begin
    query := to_tsquery('simple', search_term || ':*');

    return query
    select
      c.id,
      c.first_name,
      c.last_name,
      c.email,
      ts_rank_cd(c.search_vector, query)::real as rank
    from client c
    where c.search_vector @@ query
      and (p_company_id is null or c.company_id = p_company_id)
    order by rank desc
    limit 50;
  end;
exception when others then
  return;
end;
$function$;
