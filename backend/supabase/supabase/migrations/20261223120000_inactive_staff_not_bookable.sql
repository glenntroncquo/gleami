-- Inactive staff cannot be booked: not online, not by the salon, and an
-- existing visit cannot be moved to them. Visits they already have stay as
-- they are and remain editable. No status and 'On Leave' stay bookable (leave
-- is handled by the schedule).
--
-- The functions are the latest definitions (20261204100000_client_per_salon,
-- 20261223110000_walk_in_visits) with only the STAFF_INACTIVE check added.

create or replace function public.create_appointment(p_company_id uuid, p_staff_id uuid, p_client_id uuid, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb DEFAULT '[]'::jsonb, p_location_id uuid DEFAULT NULL::uuid, p_booked_contact jsonb DEFAULT NULL::jsonb)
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

    if exists (
      select 1
      from public.staff st
      where st.id = v_segment_staff_id
        and st.status = 'Inactive'
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'STAFF_INACTIVE');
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

create or replace function public.create_appointment_staff(p_company_id uuid, p_staff_id uuid, p_client_id uuid, p_price numeric, p_notes text, p_duration_in_minutes integer, p_start timestamp with time zone, p_end timestamp with time zone, p_actual_start timestamp with time zone, p_actual_end timestamp with time zone, p_image_path text, p_segments jsonb, p_staff_notes text DEFAULT NULL::text, p_email text DEFAULT NULL::text, p_first_name text DEFAULT NULL::text, p_last_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_location_id uuid DEFAULT NULL::uuid)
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

  elsif nullif(btrim(p_email), '') is not null then
    select f.client_id
      into v_client_id
    from private.find_or_create_client(p_company_id, p_email, p_first_name, p_last_name, p_phone) f;

    if v_client_id is null then
      return jsonb_build_object('error', 'CLIENT_RESOLVE_FAILED');
    end if;

  elsif nullif(btrim(p_phone), '') is not null then
    insert into public.client (company_id, email, first_name, last_name, phone, updated_at)
    values (
      p_company_id,
      null,
      nullif(btrim(p_first_name), ''),
      nullif(btrim(p_last_name), ''),
      private.normalize_phone(p_phone),
      now()
    )
    returning id into v_client_id;
  end if;
  -- Otherwise a walk-in: v_client_id stays null.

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

  if v_client_id is not null then
    insert into public.client_location (client_id, location_id)
    select v_client_id, a.location_id
    from public.appointment a
    where a.id = v_appointment_id
    on conflict (client_id, location_id) do nothing;
  end if;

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

    if exists (
      select 1
      from public.staff st
      where st.id = v_segment_staff_id
        and st.status = 'Inactive'
    ) then
      delete from public.appointment where id = v_appointment_id;
      return jsonb_build_object('error', 'STAFF_INACTIVE');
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
  p_location_id uuid default null,
  p_walk_in boolean default false,
  p_first_name text default null,
  p_last_name text default null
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
  v_client_id uuid;
  v_booked_contact jsonb;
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

  select a.id, a.location_id, a.company_id, a.client_id, a.booked_contact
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

  if not coalesce(p_walk_in, false) and p_client_id is not null and not exists (
    select 1 from public.client c
    where c.id = p_client_id and c.company_id = v_appt.company_id
  ) then
    return jsonb_build_object('error', 'INVALID_CLIENT');
  end if;

  if coalesce(p_walk_in, false) then
    v_client_id := null;
  else
    v_client_id := coalesce(p_client_id, v_appt.client_id);
  end if;

  if v_client_id is null then
    -- A walk-in keeps only a name on the visit, never contact details.
    v_booked_contact := private.booked_contact(
      coalesce(p_first_name, v_appt.booked_contact->>'first_name'),
      coalesce(p_last_name, v_appt.booked_contact->>'last_name'),
      null,
      null
    );
  else
    v_booked_contact := v_appt.booked_contact;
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
      -- Someone made inactive stays on the visits they already have.
      if exists (
        select 1 from public.staff st
        where st.id = v_staff_id and st.status = 'Inactive'
      ) and not exists (
        select 1 from public.appointment_segment s
        where s.appointment_id = p_appointment_id and s.staff_id = v_staff_id
      ) then
        return jsonb_build_object('error', 'STAFF_INACTIVE');
      end if;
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
        client_id = v_client_id,
        client_email = case
          when v_client_id is null then null
          when p_client_id is null then a.client_email
          else nullif(btrim(coalesce(p_client_email, '')), '')
        end,
        booked_contact = v_booked_contact,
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
    'client_id', v_client_id,
    'location_id', v_location_id,
    'start', to_char(v_visible_start at time zone v_tz, 'YYYY-MM-DD"T"HH24:MI:SS'),
    'end', to_char(v_visible_end at time zone v_tz, 'YYYY-MM-DD"T"HH24:MI:SS')
  );
end;
$$;
